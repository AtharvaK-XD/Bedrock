// Which browser-storage entries go into a "workspace backup" file and may be restored from one.
// Same rule for export and import, web and desktop. A backup file can come from anywhere (a download,
// a chat attachment), so it must never be able to set who the user is, their credentials, or their consent.
//
// This is a list of what IS allowed, matched by exact name: a new key stays out of backups until someone adds it
// here on purpose. Leave out credentials, identity, consent, plan and usage counters, anything stored per account
// (user id in the name), downloaded model lists, and bedrock_project_directory (a folder path on this computer).
const BACKUP_KEYS = new Set([
  'bedrock_model_settings',
  'bedrock_token_settings',
  'bedrock_appearance_settings',
  'bedrock_notifications_settings',
  'bedrock_generator_history',
  'bedrock_generator_sidebar_collapsed',
  'bedrock_saved_workflows',
  'bedrock_prompt_library',
  'bedrock_branching_missions',
  'bedrock_branching_tour_done',
  'bedrock_eval_runs',
  'bedrock_dropped_models',
]);

export function isBackupKey(key: string): boolean {
  return BACKUP_KEYS.has(key);
}
