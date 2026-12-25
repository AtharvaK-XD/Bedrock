import type { VercelRequest, VercelResponse } from '@vercel/node';
import { authenticateRequest } from '../_lib/auth.js';
import { getDb, UserRow } from '../_lib/db.js';
import { effectivePlan } from '../_lib/billing.js';
import { enforceRateLimit } from '../_lib/rateLimiter.js';
import { handleDesktopTicket } from '../_lib/desktopTicket.js';
import { handleUsage } from '../_lib/usage.js';
import { handleDeleteAccount, handleClerkWebhook } from '../_lib/accountDeletion.js';
import {
  DATA_LIMITS,
  PG_UNIQUE_VIOLATION,
  sendDbFailure,
  firstFieldError,
  isUnsafeLink,
  isValidBirthDate,
  hasControlChars,
  isMissingColumnError,
} from '../_lib/dataHttp.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Enforce distributed Upstash Redis rate limiting
  const allowed = await enforceRateLimit(req, res, 'general');
  if (!allowed) return;

  // Clerk's "user.deleted" webhook: called by Clerk, not by a signed-in user, so it comes before the sign-in
  // check. Its own Svix signature check is the gate. (Routed here to stay inside the 12-function Hobby cap.)
  if (req.query?.action === 'clerk-webhook') {
    return handleClerkWebhook(req, res);
  }

  const user = await authenticateRequest(req);
  if (!user) {
    return res.status(401).json({ error: 'Unauthorized: valid session token required.' });
  }

  // Desktop sign-in ticket (routed here, not a new file, to stay inside the 12-function Hobby cap)
  if (req.query?.action === 'desktop-ticket') {
    return handleDesktopTicket(req, res, user);
  }

  // "Delete my account": erases the caller's own data, then their sign-in account at Clerk
  if (req.query?.action === 'delete-account') {
    return handleDeleteAccount(req, res, user);
  }

  // How much of the 5-hour allowance is left (the mobile app's Account page)
  if (req.query?.action === 'usage') {
    return handleUsage(req, res, user);
  }

  const sql = getDb();

  // GET: Fetch profile
  if (req.method === 'GET') {
    try {
      // Only the columns this response uses: never read password_hash or billing ids here
      type ProfileRow = Omit<UserRow, 'password_hash' | 'email_verified' | 'mfa_enabled' | 'updated_at'>;
      // A deploy can be ahead of the database: migration 0020 (plan end date), 0018 (the two onboarding columns) or
      // db/roles.sql not applied yet. Each step leaves out the newest columns instead of failing every profile request.
      const attempts: Array<{ missing: string; run: () => Promise<unknown> }> = [
        {
          missing: '',
          run: () => sql`
            SELECT id, name, username, email, avatar_url, avatar_initials, plan, role, bio, location,
              organization, github, huggingface, website, joined_date, created_at, subscription_tier,
              birth_date, referral_source, plan_expires_at
            FROM "User" WHERE id = ${user.id} LIMIT 1
          `,
        },
        {
          missing: 'plan_expires_at (migration 0020)',
          run: () => sql`
            SELECT id, name, username, email, avatar_url, avatar_initials, plan, role, bio, location,
              organization, github, huggingface, website, joined_date, created_at, subscription_tier,
              birth_date, referral_source
            FROM "User" WHERE id = ${user.id} LIMIT 1
          `,
        },
        {
          missing: 'onboarding columns (migration 0018)',
          run: () => sql`
            SELECT id, name, username, email, avatar_url, avatar_initials, plan, role, bio, location,
              organization, github, huggingface, website, joined_date, created_at, subscription_tier
            FROM "User" WHERE id = ${user.id} LIMIT 1
          `,
        },
      ];
      let rows: ProfileRow[] = [];
      for (let i = 0; i < attempts.length; i++) {
        try {
          rows = (await attempts[i]!.run()) as ProfileRow[];
          if (i > 0) console.warn(`[Profile] ${attempts[i]!.missing} not available yet (or db/roles.sql not re-run); serving the profile without it`);
          break;
        } catch (err: unknown) {
          if (!isMissingColumnError(err) || i === attempts.length - 1) throw err;
        }
      }
      if (rows.length === 0 || !rows[0]) {
        return res.status(200).json({
          name: user.name,
          username: user.email.split('@')[0],
          email: user.email,
          role: user.role,
          plan: user.plan,
          avatarInitials: user.name.slice(0, 2).toUpperCase(),
        });
      }

      const u = rows[0];
      // A paid plan whose end date has passed is shown as the free plan (same rule as sign-in, api/_lib/auth.ts)
      const current = effectivePlan(u.subscription_tier, u.plan, u.plan_expires_at);
      const cleanName = u.name && !u.name.startsWith('user_') && !u.name.includes('@')
        ? u.name
        : user.name;
      const cleanInitials = u.avatar_initials || (cleanName ? cleanName.slice(0, 2).toUpperCase() : 'PA');
      const cleanEmail = u.email && !u.email.endsWith('@clerk.user') ? u.email : user.email;
      const cleanUsername = u.username || (cleanEmail && !cleanEmail.endsWith('@clerk.user') ? cleanEmail.split('@')[0] : 'architect');
      const joinedDate = u.joined_date || (u.created_at ? new Date(u.created_at).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : 'Recently');

      return res.status(200).json({
        id: u.id,
        name: cleanName,
        username: cleanUsername,
        email: cleanEmail,
        avatarUrl: u.avatar_url || '',
        avatarInitials: cleanInitials,
        plan: current.plan,
        role: u.role || 'Lead Prompt Architect',
        bio: u.bio || '',
        location: u.location || '',
        organization: u.organization || '',
        github: u.github || '',
        huggingface: u.huggingface || '',
        website: u.website || '',
        birthDate: u.birth_date || '',
        referralSource: u.referral_source || '',
        joinedDate,
        subscriptionTier: current.subscriptionTier,
        // ISO date the paid plan stops (null = no end date), and whether it already has (shown as free then)
        planExpiresAt: current.planExpiresAt,
        planExpired: current.planExpired,
      });
    } catch (err: any) {
      return sendDbFailure(res, '[Profile] GET error:', 'Failed to fetch user profile', err);
    }
  }

  // PUT: Update profile
  if (req.method === 'PUT') {
    const body = req.body || {};
    const fieldError = firstFieldError([
      [body.name, DATA_LIMITS.profileName, 'name'],
      [body.username, DATA_LIMITS.profileUsername, 'username'],
      [body.bio, DATA_LIMITS.profileBio, 'bio'],
      [body.location, DATA_LIMITS.profileShortText, 'location'],
      [body.organization, DATA_LIMITS.profileShortText, 'organization'],
      [body.github, DATA_LIMITS.profileLink, 'github'],
      [body.huggingface, DATA_LIMITS.profileLink, 'huggingface'],
      [body.website, DATA_LIMITS.profileLink, 'website'],
      [body.birthDate, DATA_LIMITS.profileBirthDate, 'birthDate'],
      [body.referralSource, DATA_LIMITS.profileReferralSource, 'referralSource'],
    ]);
    if (fieldError) {
      return res.status(400).json({ error: fieldError });
    }

    // Onboarding answers (migration 0018). An answer that is absent is left as it is; '' or null clears it.
    const hasBirthDate = body.birthDate !== undefined;
    const hasReferralSource = body.referralSource !== undefined;
    const birthDate = typeof body.birthDate === 'string' ? body.birthDate.trim() : '';
    const referralSource = typeof body.referralSource === 'string' ? body.referralSource.trim() : '';
    if (birthDate && !isValidBirthDate(birthDate)) {
      return res.status(400).json({ error: 'birthDate must be a real date written YYYY-MM-DD (for example 2000-01-31)' });
    }
    if (hasControlChars(referralSource)) {
      return res.status(400).json({ error: 'referralSource must be plain text' });
    }
    // Partial update: a field that is not in the request is left as it is; '' or null clears it. (Before, every save
    // wrote all eight columns, so a request with only { name } - onboarding, the name repair in useUserProfile -
    // set the user's username, bio, location, organization and links to NULL.)
    const PROFILE_FIELDS = ['name', 'username', 'bio', 'location', 'organization', 'github', 'huggingface', 'website'] as const;
    const has = (f: (typeof PROFILE_FIELDS)[number]) => body[f] !== undefined;
    const onboardingOnly = (hasBirthDate || hasReferralSource) && !PROFILE_FIELDS.some(has);
    for (const field of ['github', 'huggingface', 'website'] as const) {
      if (body[field] && isUnsafeLink(body[field])) {
        return res.status(400).json({ error: `${field} must be a normal web link (http or https)` });
      }
    }

    try {
      if (hasBirthDate || hasReferralSource) {
        // Done first and on its own statement, so a database that is not ready (migration 0018 or db/roles.sql
        // missing) is reported before anything else is changed.
        try {
          await sql`
            UPDATE "User"
            SET
              birth_date = CASE WHEN ${hasBirthDate}::boolean THEN ${birthDate || null}::text ELSE birth_date END,
              referral_source = CASE WHEN ${hasReferralSource}::boolean THEN ${referralSource || null}::text ELSE referral_source END,
              updated_at = NOW()
            WHERE id = ${user.id}
          `;
        } catch (err: unknown) {
          if (!isMissingColumnError(err)) throw err;
          console.error('[Profile] PUT: onboarding columns not available (migration 0018 / db/roles.sql not applied yet)');
          return res.status(503).json({
            error: 'Onboarding answers cannot be saved yet',
            code: 'ONBOARDING_FIELDS_NOT_READY',
            message: 'This part of your profile cannot be saved right now. Please try again later.',
          });
        }
        if (onboardingOnly) {
          return res.status(200).json({ message: 'Profile updated successfully', success: true });
        }
      }

      // Nothing of the regular profile was sent (for example an empty body): nothing to change
      if (!PROFILE_FIELDS.some(has)) {
        return res.status(200).json({ message: 'Profile updated successfully', success: true });
      }

      // The name is required in the table: an empty one keeps the current name
      const name = typeof body.name === 'string' && body.name.trim() ? body.name : null;
      const value = (f: (typeof PROFILE_FIELDS)[number]) => (typeof body[f] === 'string' && body[f] ? body[f] : null);

      await sql`
        UPDATE "User"
        SET
          name = CASE WHEN ${name !== null}::boolean THEN ${name}::text ELSE name END,
          username = CASE WHEN ${has('username')}::boolean THEN ${value('username')}::text ELSE username END,
          bio = CASE WHEN ${has('bio')}::boolean THEN ${value('bio')}::text ELSE bio END,
          location = CASE WHEN ${has('location')}::boolean THEN ${value('location')}::text ELSE location END,
          organization = CASE WHEN ${has('organization')}::boolean THEN ${value('organization')}::text ELSE organization END,
          github = CASE WHEN ${has('github')}::boolean THEN ${value('github')}::text ELSE github END,
          huggingface = CASE WHEN ${has('huggingface')}::boolean THEN ${value('huggingface')}::text ELSE huggingface END,
          website = CASE WHEN ${has('website')}::boolean THEN ${value('website')}::text ELSE website END,
          updated_at = NOW()
        WHERE id = ${user.id}
      `;

      return res.status(200).json({
        message: 'Profile updated successfully',
        success: true,
      });
    } catch (err: any) {
      if (err?.code === PG_UNIQUE_VIOLATION) {
        return res.status(409).json({
          error: 'Profile value already in use',
          code: 'PROFILE_VALUE_TAKEN',
          message: 'That username is already taken. Please choose another one.',
        });
      }
      return sendDbFailure(res, '[Profile] PUT error:', 'Failed to update user profile', err);
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
