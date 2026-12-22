import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Download as DownloadIcon } from 'lucide-react';
import { PageTransition } from '../components/layout/PageTransition';
import { MOBILE_VERSION, mobileDownloadUrl } from '../lib/downloads';
import { deviceKind, findMobileRelease, type MobileRelease } from '../lib/mobileRelease';

const STEPS = [
  ['Open the file', 'When the download is finished, tap Bedrock-Mobile.apk in the notification or in your Downloads.'],
  ['Allow the install', 'Android may ask whether your browser can install apps. Allow it, then go back.'],
  ['Tap Install', 'Open Bedrock and sign in with the same account as on the website.'],
];

/** The page to share: bedrockxai.com/download. On an Android phone the download starts by itself. */
export default function Download() {
  const device = deviceKind(navigator.userAgent, navigator.maxTouchPoints);
  const [release, setRelease] = useState<MobileRelease>({ version: MOBILE_VERSION, url: mobileDownloadUrl(MOBILE_VERSION) });
  const [started, setStarted] = useState(false);

  useEffect(() => {
    const before = document.title;
    document.title = 'Download Bedrock for Android';
    return () => {
      document.title = before;
    };
  }, []);

  useEffect(() => {
    let here = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void findMobileRelease().then((found) => {
      if (!here) return;
      if (found) setRelease(found);
      if (device !== 'android') return;
      // A moment to see the page first. The file is an attachment, so the browser stays on this page.
      timer = setTimeout(() => {
        setStarted(true);
        window.location.assign((found ?? { url: mobileDownloadUrl(MOBILE_VERSION) }).url);
      }, 1200);
    });
    return () => {
      here = false;
      clearTimeout(timer);
    };
  }, [device]);

  return (
    <PageTransition className="bg-black text-white font-sans selection:bg-copper-500/40 selection:text-white min-h-screen flex flex-col">
      <header className="w-full max-w-5xl mx-auto px-6 h-20 flex items-center justify-between">
        <Link to="/" className="flex items-center gap-3">
          <img src="/logo-tight.png" alt="" className="w-8 h-8 object-contain" />
          <span className="font-semibold tracking-tight">Bedrock</span>
        </Link>
        <Link to="/" className="inline-flex items-center gap-1.5 text-sm text-gray-400 hover:text-white transition-colors">
          <ArrowLeft className="w-4 h-4" />
          Back to home
        </Link>
      </header>

      <main className="flex-1 w-full max-w-5xl mx-auto px-6 py-12 sm:py-20">
        <h1 className="font-display font-medium text-5xl sm:text-7xl leading-[0.95] tracking-tight mb-6">
          Bedrock on <br />
          <span className="text-gray-400">your phone.</span>
        </h1>
        <p className="text-lg text-gray-400 font-light leading-relaxed max-w-xl mb-10">
          Turn a rough idea into a finished prompt wherever you are. Your prompts, workflows and plan are the same as on the website.
        </p>

        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-6">
          <a
            href={release.url}
            download
            onClick={() => setStarted(true)}
            className="inline-flex items-center justify-center gap-3 px-8 sm:px-10 py-5 bg-white text-black rounded-full font-semibold text-lg hover:bg-gray-100 transition-all shadow-[0_0_20px_rgba(255,255,255,0.1)]"
          >
            <DownloadIcon className="w-5 h-5 shrink-0" />
            Download for Android
          </a>
          <div className="flex flex-col text-sm text-gray-500 font-medium">
            <span>Version {release.version}, free</span>
            <span>Android 7 or newer</span>
          </div>
        </div>

        <p role="status" className="mt-6 text-sm text-gray-400 max-w-xl min-h-[2.5rem]">
          {started
            ? 'Your download has started. If nothing happens, tap the button. If you opened this page inside another app, open it in Chrome instead.'
            : device === 'android'
              ? 'Your download starts in a moment.'
              : device === 'ios'
                ? 'The iPhone app is not available yet. Until then, Bedrock works in your browser.'
                : 'This app is for Android phones. Open bedrockxai.com/download on your phone to install it.'}
        </p>

        <h2 className="font-display text-2xl sm:text-3xl tracking-tight mt-16 mb-8">How to install it</h2>
        <ol className="grid gap-8 md:grid-cols-3">
          {STEPS.map(([title, text], i) => (
            <li key={title} className="border-t border-white/10 pt-5">
              <h3 className="text-lg font-medium mb-2">
                {i + 1}. {title}
              </h3>
              <p className="text-sm text-gray-400 font-light leading-relaxed">{text}</p>
            </li>
          ))}
        </ol>
        <p className="mt-10 text-sm text-gray-400 font-light max-w-xl">The app tells you when a new version is available.</p>
      </main>

      <footer className="w-full py-8 border-t border-white/10 text-center text-xs text-gray-500">
        <Link to="/privacy" className="hover:text-white transition-colors">Privacy</Link>
        <span className="mx-3">·</span>
        <Link to="/terms" className="hover:text-white transition-colors">Terms</Link>
      </footer>
    </PageTransition>
  );
}
