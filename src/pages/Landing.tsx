import { useState, lazy, Suspense, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AuthCard } from '../components/auth/AuthCard';
import { Shield, Cpu, Layout, Layers, Database, Globe, Plus, Smartphone } from 'lucide-react';
import { AppleLogo, WindowsLogo } from '../components/ui/ModelLogos';
import { PageTransition } from '../components/layout/PageTransition';
// three.js is large, so the 3D background loads after the page is usable.
const Scene3D = lazy(() => import('../components/landing/Scene3D').then((m) => ({ default: m.Scene3D })));
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { cn } from '../lib/utils';
import { useAuth } from '../lib/useAuth';
import { WINDOWS_DOWNLOAD_URL, MAC_DOWNLOAD_URL, SOURCE_REPO_URL, APP_VERSION } from '../lib/downloads';

gsap.registerPlugin(ScrollTrigger);

const RevealText = ({ text, className, containerClassName }: { text: string, className?: string, containerClassName?: string }) => (
  <span className={cn(containerClassName)}>
    {text.split(" ").map((word, i, arr) => {
      const isLast = i === arr.length - 1;
      return (
        <span key={i}>
          <span className={cn("reveal-word inline-block", className)}>{word}</span>
          {!isLast && " "}
        </span>
      );
    })}
  </span>
);

const FAQS = [
  {
    q: "What is Bedrock?",
    a: "Bedrock is an engineering-grade prompt and agent workstation. It combines multi-agent synthesis, visual DAG branching, real-time multi-model benchmarking, and native multi-target exports into a single unified developer environment."
  },
  {
    q: "Is Bedrock completely free to use?",
    a: "Yes. The native desktop workstation (macOS and Windows) is 100% free with BYOK (Bring Your Own Key) freedom—meaning zero subscription paywalls, zero model throttling, and unlimited local workflows. The web version includes generous free access, with optional Pro and Ultimate cloud tiers for hosted serverless infrastructure."
  },
  {
    q: "How does Visual DAG Branching work?",
    a: "Visual Branching allows you to orchestrate non-linear prompt pipelines as a directed acyclic graph (DAG). You can connect condition routers, dynamic variable stores, iterative self-correction loops, and multi-model consensus merges without writing custom orchestration code."
  },
  {
    q: "Which AI models and providers can I run?",
    a: "Bedrock supports 10+ frontier and open-source models, including Anthropic Claude 3.7 Sonnet, OpenAI GPT-4o, Google Gemini 2.5, DeepSeek-R1, Meta Llama 3.3, and Qwen, via direct provider APIs (Anthropic, OpenAI, Google AI Studio, Groq, OpenRouter, and Perplexity)."
  },
  {
    q: "How does Bedrock protect my API keys and privacy?",
    a: "In the desktop app, your API keys and prompts are stored strictly on your local machine and never transmitted to Bedrock servers. Requests communicate directly with your selected AI provider endpoints via secure encrypted TLS."
  },
  {
    q: "What formats can I export my prompts and pipelines into?",
    a: "Bedrock compiles prompts into 15+ production-ready formats with one click, including native .cursorrules, CLAUDE.md, Windsurf Cascade, GitHub Copilot instructions, Vercel AI SDK routes, Python Anthropic/OpenAI SDK clients, and raw cURL payloads."
  },
  {
    q: "Which operating systems and platforms are supported?",
    a: "Bedrock is available as a native desktop application for Windows (.exe with automated background updates), macOS (.dmg for Apple Silicon and Intel), as an app for Android phones, and directly in your browser as a responsive web app."
  }
];

export default function Landing() {
  const containerRef = useRef<HTMLDivElement>(null);
  const horizontalScrollRef = useRef<HTMLDivElement>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const { isLoggedIn, isLoaded } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (isLoaded && isLoggedIn) {
      navigate('/app', { replace: true });
    }
  }, [isLoaded, isLoggedIn, navigate]);
  
  useEffect(() => {
    // People who asked for less motion (in the app or in their operating system) get the final state straight away.
    // The pinned horizontal gallery still scrolls, because it is how the content is reached.
    const reduceMotion =
      document.documentElement.classList.contains('reduce-motion') ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const reveal = (target: gsap.TweenTarget, from: gsap.TweenVars, to: gsap.TweenVars) => {
      if (!reduceMotion) return gsap.fromTo(target, from, to);
      const { duration: _d, delay: _de, stagger: _s, ease: _e, scrollTrigger: _st, ...finalState } = to;
      return gsap.set(target, finalState);
    };

    const ctx = gsap.context(() => {
      // Hero Animation
      reveal('.hero-fade-up', 
        { y: 40, opacity: 0 },
        { y: 0, opacity: 1, duration: 1.2, stagger: 0.15, ease: 'power4.out', delay: 0.2 }
      );

      if (!reduceMotion) gsap.to('.hero-title-parallax', {
        y: -150,
        ease: 'none',
        scrollTrigger: {
          trigger: '.hero-section',
          start: 'top top',
          end: 'bottom top',
          scrub: true
        }
      });

      // Vertical Reveal Containers
      gsap.utils.toArray('.reveal-container:not(.horizontal-reveal)').forEach((container: any) => {
        const words = container.querySelectorAll('.reveal-word');
        if (words.length === 0) return;

        reveal(words, 
          { opacity: 0, y: 20, filter: 'blur(8px)' },
          {
            opacity: 1,
            y: 0,
            filter: 'blur(0px)',
            stagger: 0.1,
            ease: 'none',
            scrollTrigger: {
              trigger: container,
              start: 'top 85%',
              end: 'bottom 60%',
              scrub: 1.5,
            }
          }
        );
      });

      // Horizontal Scroll Pinned Gallery
      if (horizontalScrollRef.current) {
        const sections = gsap.utils.toArray('.horizontal-panel');
        const scrollTween = gsap.to(sections, {
          xPercent: -100 * (sections.length - 1),
          ease: 'none',
          scrollTrigger: {
            trigger: '.horizontal-container',
            pin: true,
            scrub: 1,
            snap: 1 / (sections.length - 1),
            end: () => "+=" + horizontalScrollRef.current?.offsetWidth
          }
        });

        // Horizontal Reveal Containers
        gsap.utils.toArray('.horizontal-reveal').forEach((container: any) => {
          const words = container.querySelectorAll('.reveal-word');
          if (words.length === 0) return;
          
          reveal(words, 
            { opacity: 0, x: 20, filter: 'blur(8px)' },
            {
              opacity: 1,
              x: 0,
              filter: 'blur(0px)',
              stagger: 0.1,
              ease: 'none',
              scrollTrigger: {
                trigger: container,
                containerAnimation: scrollTween,
                start: 'left 85%',
                end: 'left 40%',
                scrub: 1.5,
              }
            }
          );
        });
      }

      // Standard reveals
      gsap.utils.toArray('.reveal-section').forEach((section: any) => {
        reveal(section,
          { opacity: 0, y: 50 },
          { 
            opacity: 1, 
            y: 0, 
            duration: 1.2, 
            ease: 'power3.out',
            scrollTrigger: {
              trigger: section,
              start: 'top 85%',
            }
          }
        );
      });

      // Staggered feature cards
      reveal('.feature-card',
        { opacity: 0, y: 30 },
        {
          opacity: 1,
          y: 0,
          duration: 1,
          stagger: 0.1,
          ease: 'power3.out',
          scrollTrigger: {
            trigger: '.features-grid',
            start: 'top 80%',
          }
        }
      );

      // IDE Code Line typing effect on scroll
      reveal('.code-line',
        { opacity: 0, x: -20 },
        {
          opacity: 1,
          x: 0,
          stagger: 0.2,
          duration: 0.5,
          ease: 'power2.out',
          scrollTrigger: {
            trigger: '.ide-section',
            start: 'top 60%',
          }
        }
      );

    }, containerRef);
    
    return () => ctx.revert();
  }, []);

  // Split text for scrub reveal
  const statementText = "Bedrock bridges the gap between raw human concepts and machine execution, transforming chaotic ideas into production-grade agent directives, visual media prompts, and orchestrated DAG pipelines.";

  return (
    <PageTransition className="bg-black text-white font-sans selection:bg-copper-500/40 selection:text-white relative overflow-hidden flex flex-col min-h-screen">
      <div ref={containerRef} className="relative z-10 w-full">
        
        {/* Realistic 3D Background Element */}
        <div className="fixed inset-0 w-full h-screen pointer-events-none z-0 overflow-hidden">
          <div className="absolute inset-0 opacity-[0.03] bg-[url('/noise.svg')] z-10"></div>
          <Suspense fallback={null}>
            <Scene3D />
          </Suspense>
        </div>

        {/* Hero Section */}
        <section className="hero-section relative z-10 w-full min-h-screen flex items-center justify-center py-6 px-8 lg:px-24">
          <div className="w-full flex flex-col lg:flex-row items-center justify-between gap-16 lg:gap-8">
            <div className="w-full lg:w-[50%] flex flex-col justify-center max-w-2xl lg:pr-10 z-10 mix-blend-difference">
              <h1 className="hero-title-parallax font-display font-medium text-[clamp(4.5rem,9vw,9rem)] leading-[0.85] tracking-tight mb-8 text-white -ml-1">
                Intelligence, <br />
                <span className="text-gray-400">shaped by you.</span>
              </h1>
              
              <p className="hero-fade-up text-lg md:text-xl text-gray-400 leading-relaxed max-w-xl font-light mb-12">
                Turn a rough idea into a prompt your AI tool can build from. Answer a few questions, get a clear, complete prompt, then test it on different models.
              </p>

              <div className="hero-fade-up flex flex-col items-start gap-4">
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-6">
                  <a 
                    href={WINDOWS_DOWNLOAD_URL} 
                    download
                    className="inline-flex items-center justify-center gap-3 px-10 py-5 bg-white text-black rounded-full font-semibold text-lg hover:bg-gray-100 transition-all shadow-[0_0_20px_rgba(255,255,255,0.1)] hover:shadow-[0_0_30px_rgba(255,255,255,0.2)]"
                  >
                    <WindowsLogo className="w-5 h-5 shrink-0" />
                    Download for Windows
                  </a>
                  <div className="flex flex-col text-sm text-gray-500 font-medium">
                    <span>Version {APP_VERSION}</span>
                    <span>Native Desktop Experience</span>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 pl-1">
                  <span className="text-xs text-gray-500 font-light">Available for macOS:</span>
                  <a
                    href={MAC_DOWNLOAD_URL}
                    download
                    data-cursor="hover"
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium text-gray-300 bg-white/5 border border-white/10 hover:bg-white/10 hover:text-white hover:border-white/20 transition-all duration-200"
                  >
                    <AppleLogo className="w-3.5 h-3.5 shrink-0" />
                    Download for Mac (.dmg)
                  </a>
                  <span className="text-xs text-gray-500 font-light">(Beta Version)</span>
                </div>

                <Link
                  to="/download"
                  data-cursor="hover"
                  className="inline-flex items-center justify-center gap-3 px-6 sm:px-8 py-4 rounded-full text-sm sm:text-base font-semibold text-white bg-white/5 border border-white/20 hover:bg-white/10 hover:border-white/40 transition-all duration-200"
                >
                  <Smartphone className="w-5 h-5 shrink-0" />
                  Download Bedrock mobile app for free
                </Link>
              </div>
            </div>

            <div className="hero-fade-up w-full lg:w-[40%] max-w-[440px] flex justify-center lg:justify-end z-20">
              <div data-cursor="hover" className="w-full rounded-[2rem] p-1 bg-gradient-to-b from-white/10 to-transparent shadow-2xl backdrop-blur-xl">
                <AuthCard />
              </div>
            </div>
          </div>

          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 opacity-40 z-20 hero-fade-up animate-bounce">
            <div className="text-[9px] uppercase tracking-[0.2em] text-white font-medium">Scroll</div>
            <div className="w-[1px] h-6 bg-gradient-to-b from-white/50 to-transparent"></div>
          </div>
        </section>

        {/* Text Reveal Statement Section */}
        <section className="relative z-10 w-full min-h-screen flex flex-col items-center justify-center px-6 sm:px-12 py-24 sm:py-32">
          {/* Launch & Community Showcase */}
          <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-6 mb-12 sm:mb-16 z-20">
            <a
              href="https://www.producthunt.com/products/bedrock-6?embed=true&utm_source=badge-featured&utm_medium=badge&utm_campaign=badge-bedrock-7"
              target="_blank"
              rel="noopener noreferrer"
              data-cursor="hover"
              title="Bedrock on Product Hunt"
              className="group relative inline-flex items-center transition-all duration-300 hover:scale-105 hover:drop-shadow-[0_0_24px_rgba(255,97,84,0.45)]"
            >
              <img
                src="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1316648&theme=dark&t=1794771424840"
                alt="Bedrock - The layer between your idea and your build. | Product Hunt"
                width={250}
                height={54}
                className="h-11 sm:h-12 w-auto object-contain select-none"
                draggable={false}
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).src = '/logos/producthunt-badge.svg';
                }}
              />
            </a>

            <a
              href="https://launchbuff.com/products/bedrock-8pw783"
              target="_blank"
              rel="noopener noreferrer"
              data-cursor="hover"
              title="Featured on LaunchBuff"
              className="group relative inline-flex items-center transition-all duration-300 hover:scale-105 hover:drop-shadow-[0_0_24px_rgba(230,127,0,0.45)]"
            >
              <img
                src="https://launchbuff.com/badge-featured-dark.svg"
                alt="Featured on LaunchBuff"
                width={256}
                height={80}
                className="h-11 sm:h-12 w-auto object-contain select-none"
                draggable={false}
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).src = '/logos/badge-featured-dark.svg';
                }}
              />
            </a>

            <a
              href="https://fazier.com/launches/bedrockxai.com"
              target="_blank"
              rel="noopener noreferrer"
              data-cursor="hover"
              title="Featured on Fazier"
              className="group relative inline-flex items-center transition-all duration-300 hover:scale-105 hover:drop-shadow-[0_0_24px_rgba(75,87,119,0.6)]"
            >
              <img
                src="https://fazier.com/api/v1//public/badges/launch_badges.svg?badge_type=featured&theme=dark"
                alt="Featured on Fazier"
                width={182}
                height={43}
                className="h-11 sm:h-12 w-auto object-contain select-none"
                draggable={false}
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).src = '/logos/fazier-badge.svg';
                }}
              />
            </a>

            <a
              href="https://twelve.tools/bedrockxai"
              target="_blank"
              rel="noopener noreferrer"
              data-cursor="hover"
              title="Featured on Twelve Tools"
              className="group relative inline-flex items-center transition-all duration-300 hover:scale-105 hover:drop-shadow-[0_0_24px_rgba(255,255,255,0.35)]"
            >
              <img
                src="https://twelve.tools/badge0-white.svg"
                alt="Featured on Twelve Tools"
                width={148}
                height={40}
                className="h-11 sm:h-12 w-auto object-contain select-none rounded-lg"
                draggable={false}
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).src = '/logos/twelve-tools-badge.svg';
                }}
              />
            </a>
          </div>

          <div className="reveal-container max-w-5xl mx-auto text-center flex flex-col gap-12">
            <h2 className="font-display font-medium text-4xl md:text-6xl leading-tight tracking-tight text-white flex flex-wrap justify-center gap-x-3 gap-y-2 md:gap-x-4">
              <RevealText text="Stop guessing with LLMs." />
              <div className="basis-full h-0 hidden md:block"></div>
              <RevealText text="Start engineering." className="text-copper-500 italic" />
            </h2>
            
            <p className="relative text-2xl md:text-4xl font-light leading-relaxed max-w-4xl mx-auto flex flex-wrap justify-center gap-x-3 gap-y-2 mt-8">
              <RevealText text={statementText} className="font-editorial" />
            </p>
          </div>
        </section>

        {/* Horizontal Scroll Gallery (Pinned) */}
        <section className="horizontal-container relative z-10 w-full h-screen overflow-hidden">
          <div ref={horizontalScrollRef} className="h-full w-[300vw] flex">
            
            <div className="horizontal-panel w-screen h-full flex flex-col justify-center px-6 sm:px-12">
              <div className="max-w-7xl mx-auto w-full">
                <div className="reveal-container max-w-2xl">
                  <h3 className="font-display text-[clamp(4rem,8vw,10rem)] leading-[0.9] tracking-tight mb-8"><RevealText text="The Arena" /></h3>
                  <p className="text-2xl text-gray-400 font-light"><RevealText text="Benchmark your prompts side-by-side across 10 frontier models in real time. Compare Claude 3.7, GPT-4o, DeepSeek-R1, and Gemini 2.5 with live latency and token telemetry." /></p>
                </div>
              </div>
            </div>
            
            <div className="horizontal-panel w-screen h-full flex flex-col justify-center px-6 sm:px-12">
              <div className="max-w-7xl mx-auto w-full">
                <div className="horizontal-reveal reveal-container max-w-2xl">
                  <h3 className="font-display text-[clamp(4rem,8vw,10rem)] leading-[0.9] tracking-tight mb-8"><RevealText text="Branching Canvas" /></h3>
                  <p className="text-2xl text-gray-400 font-light"><RevealText text="Orchestrate non-linear prompt pipelines on a visual DAG canvas. Build complex logic with condition routers, dynamic data stores, script transforms, and consensus merges." /></p>
                </div>
              </div>
            </div>
            
            <div className="horizontal-panel w-screen h-full flex flex-col justify-center px-6 sm:px-12">
              <div className="max-w-7xl mx-auto w-full">
                <div className="horizontal-reveal reveal-container max-w-2xl">
                  <h3 className="font-display text-[clamp(4rem,8vw,10rem)] leading-[0.9] tracking-tight mb-8"><RevealText text="Physics Deck" /></h3>
                  <p className="text-2xl text-gray-400 font-light"><RevealText text="Explore curated blueprints on an expansive physics deck with infinite zoom from 5% to 300%. Drag blueprints with 1:1 inertia and compile directly into 15 IDE rules and SDKs." /></p>
                </div>
              </div>
            </div>

          </div>
        </section>

        {/* Code / API IDE Section */}
        <section className="ide-section relative z-10 w-full min-h-screen flex items-center justify-center py-40 px-6 sm:px-12">
          <div className="max-w-7xl mx-auto flex flex-col lg:flex-row items-center gap-16">
            <div className="reveal-container w-full lg:w-1/2 flex flex-col gap-8">
              <h2 className="font-display text-5xl md:text-6xl tracking-tight"><RevealText text="Multi-Target Export." /> <br/><RevealText text="15 Ready Formats." /></h2>
              <p className="text-xl text-gray-400 font-light max-w-lg">
                <RevealText text="Bedrock compiles any prompt into native .cursorrules, CLAUDE.md, Windsurf Cascade, GitHub Copilot instructions, Vercel AI SDK routes, Python clients, and raw cURL payloads with a single click." />
              </p>
            </div>
            <div className="w-full lg:w-1/2">
              <div className="w-full rounded-2xl bg-black/20 backdrop-blur-xl border border-white/10 shadow-2xl overflow-hidden font-mono text-sm leading-relaxed" data-cursor="hover">
                <div className="flex items-center gap-2.5 px-4 py-3 bg-white/[0.03] border-b border-white/10">
                  <div className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#ff5f56]" />
                    <span className="w-2.5 h-2.5 rounded-full bg-[#ffbd2e]" />
                    <span className="w-2.5 h-2.5 rounded-full bg-[#27c93f]" />
                  </div>
                  <span className="text-xs text-gray-400 font-mono ml-1">export_agent.py</span>
                </div>
                <div className="p-6 text-gray-300">
                  <div className="code-line"><span className="text-pink-400">import</span> anthropic</div>
                  <div className="code-line"><span className="text-pink-400">import</span> json</div>
                  <div className="code-line mb-4"></div>
                  <div className="code-line text-gray-500"># Compiled via Bedrock Multi-Target Exporter</div>
                  <div className="code-line"><span className="text-blue-400">BEDROCK_DIRECTIVE</span> = <span className="text-yellow-300">"""</span></div>
                  <div className="code-line text-yellow-300">&lt;role&gt;Autonomous Senior Software Engineer&lt;/role&gt;</div>
                  <div className="code-line text-yellow-300">&lt;negative_constraints&gt;No any types. Zero unhandled rejections.&lt;/negative_constraints&gt;</div>
                  <div className="code-line text-yellow-300">&lt;verification_protocol&gt;tsc --noEmit &amp;&amp; npm run build&lt;/verification_protocol&gt;</div>
                  <div className="code-line text-yellow-300">"""</div>
                  <div className="code-line mb-4"></div>
                  <div className="code-line">client = anthropic.Anthropic()</div>
                  <div className="code-line">stream = client.messages.stream(</div>
                  <div className="code-line pl-4">model=<span className="text-yellow-300">"claude-3-7-sonnet"</span>,</div>
                  <div className="code-line pl-4">max_tokens=<span className="text-purple-400">4096</span>,</div>
                  <div className="code-line pl-4">system=BEDROCK_DIRECTIVE,</div>
                  <div className="code-line pl-4">messages=[{`{"role": "user", "content": "Build feature"}`}]</div>
                  <div className="code-line">)</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Realistic Feature Grid */}
        <section className="relative z-10 w-full min-h-screen flex flex-col justify-center py-32 px-6 sm:px-12 max-w-7xl mx-auto">
          <div className="reveal-container text-center mb-24">
            <h2 className="font-display text-5xl md:text-7xl tracking-tight mb-6"><RevealText text="Everything you need." /></h2>
            <p className="text-xl text-gray-400 font-light"><RevealText text="A unified workstation for modern prompt and agent engineering." /></p>
          </div>
          <div className="features-grid grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {[
              { icon: <Cpu className="w-5 h-5" />, title: "Multi-Agent Synthesis", desc: "Transforms raw briefs into production directives with clarifying questions across 7 archetypes including Coding, Image, and Video Generation." },
              { icon: <Layers className="w-5 h-5" />, title: "Visual DAG Branching", desc: "Node-based canvas for non-linear prompt orchestration. Build complex logic with condition routers, dynamic data stores, and consensus merges." },
              { icon: <Layout className="w-5 h-5" />, title: "Side-by-Side Arena", desc: "Instantly benchmark your refined prompts across 10 frontier models including Claude 3.7, GPT-4o, DeepSeek-R1, and Gemini 2.5." },
              { icon: <Shield className="w-5 h-5" />, title: "Local Privacy & BYOK", desc: "Native desktop workstation for macOS and Windows. Bring your own API keys: they are stored on your device only and go straight to the AI provider you choose, never to Bedrock servers." },
              { icon: <Database className="w-5 h-5" />, title: "Tactile Physics Deck", desc: "Interactive blueprint catalog featuring infinite zoom from 5% to 300%, freeform 1:1 momentum physics, and curated engineering patterns." },
              { icon: <Globe className="w-5 h-5" />, title: "15-Target Exporters", desc: "Export directly into .cursorrules, CLAUDE.md, Windsurf, Copilot, Vercel AI SDK, Python, cURL, and typed JSON API payloads." }
            ].map((feature, idx) => (
              <div key={idx} data-cursor="hover" className="feature-card group flex flex-col p-8 rounded-3xl bg-sf-0a0a0a/80 backdrop-blur-md border border-white/5 hover:border-white/10 transition-colors duration-500">
                <div className="w-10 h-10 rounded-xl bg-white/5 flex items-center justify-center text-gray-300 mb-6 group-hover:text-copper-400 group-hover:bg-copper-500/10 transition-colors duration-500">
                  {feature.icon}
                </div>
                <h3 className="text-xl font-medium text-white mb-2">{feature.title}</h3>
                <p className="text-gray-400 text-sm font-light leading-relaxed">{feature.desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Immersive CTA */}
        <section className="reveal-section relative z-10 w-full min-h-screen flex flex-col items-center justify-center py-40 px-6 sm:px-12 text-center">
          
          <h2 className="reveal-container font-display font-medium text-5xl md:text-8xl tracking-tight text-white mb-8">
            <RevealText text="Ready to build?" />
          </h2>
          <a 
            href={WINDOWS_DOWNLOAD_URL} 
            download
            data-cursor="hover"
            className="inline-flex items-center justify-center gap-3 px-12 py-6 bg-white text-black rounded-full font-bold text-xl hover:bg-gray-100 hover:scale-[1.02] transition-all duration-300 shadow-[0_0_40px_rgba(255,255,255,0.15)] cursor-pointer"
          >
            <WindowsLogo className="w-5 h-5 shrink-0" />
            Download Bedrock Free
          </a>
          <div className="flex items-center gap-2 mt-5 text-xs text-gray-500 font-light">
            <span>Available for macOS:</span>
            <a
              href={MAC_DOWNLOAD_URL}
              download
              data-cursor="hover"
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium text-gray-300 bg-white/5 border border-white/10 hover:bg-white/10 hover:text-white hover:border-white/20 transition-all duration-200"
            >
              <AppleLogo className="w-3.5 h-3.5 shrink-0" />
              Download for Mac (.dmg)
            </a>
          </div>
          <Link
            to="/download"
            data-cursor="hover"
            className="mt-6 inline-flex items-center justify-center gap-3 px-6 sm:px-8 py-4 rounded-full text-sm sm:text-base font-semibold text-white bg-white/5 border border-white/20 hover:bg-white/10 hover:border-white/40 transition-all duration-200"
          >
            <Smartphone className="w-5 h-5 shrink-0" />
            Download Bedrock mobile app for free
          </Link>
        </section>

        {/* Transparent FAQs (Floating Directly Over 3D Canvas) */}
        <section className="relative z-10 w-full py-32 px-6 sm:px-12 max-w-5xl mx-auto">
          <div className="reveal-container mb-16">
            <h2 className="font-display text-4xl sm:text-6xl md:text-7xl tracking-tight text-white mb-6">
              <RevealText text="Frequently Asked Questions." />
            </h2>
            <p className="text-lg sm:text-xl text-gray-400 font-light max-w-2xl">
              <RevealText text="Everything you need to know about the Bedrock workstation, model routing, local privacy, and pipeline orchestration." />
            </p>
          </div>

          <div className="divide-y divide-white/10 border-t border-b border-white/10">
            {FAQS.map((faq, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={idx} className="transition-colors">
                  <button
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    className="w-full py-7 flex items-center justify-between text-left gap-6 group cursor-pointer focus:outline-none"
                    data-cursor="hover"
                    aria-expanded={isOpen}
                  >
                    <span className="text-xl sm:text-2xl font-display font-medium text-white/90 group-hover:text-copper-400 transition-colors">
                      {faq.q}
                    </span>
                    <div className={cn(
                      "w-8 h-8 rounded-full flex items-center justify-center shrink-0 border border-white/10 text-gray-400 group-hover:text-white group-hover:border-white/30 transition-all duration-300",
                      isOpen && "border-copper-500/50 text-copper-400 rotate-45 bg-copper-500/10"
                    )}>
                      <Plus className="w-4 h-4" />
                    </div>
                  </button>
                  {isOpen && (
                    <div className="pb-8 pt-1 text-gray-400 font-light text-base sm:text-lg leading-relaxed max-w-4xl animate-in fade-in duration-200">
                      {faq.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Minimal Footer */}
        <footer className="relative z-10 w-full py-12 px-6 sm:px-12 flex flex-col items-center justify-between text-sm text-gray-500 font-light border-t border-white/5">
          <div className="w-full flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex flex-col sm:flex-row items-center gap-2 sm:gap-4">
              <p>© 2026 Bedrock. All rights reserved.</p>
              <span className="hidden sm:inline text-gray-700">·</span>
              <p className="text-gray-400">
                Architected &amp; built by <a href="https://www.linkedin.com/in/atharva-kulkarni-a16a5a3b9/" target="_blank" rel="noopener noreferrer" className="text-copper-400 hover:text-copper-300 font-medium transition-colors">Atharva Kulkarni</a>
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-6 mt-4 sm:mt-0">
              <a 
                href="https://www.linkedin.com/in/atharva-kulkarni-a16a5a3b9/" 
                target="_blank" 
                rel="noopener noreferrer" 
                data-cursor="hover" 
                className="hover:text-white transition-colors"
              >
                LinkedIn
              </a>
              <a 
                href={SOURCE_REPO_URL} 
                target="_blank" 
                rel="noopener noreferrer" 
                data-cursor="hover" 
                className="hover:text-white transition-colors"
              >
                GitHub
              </a>
              <Link to="/pricing" data-cursor="hover" className="hover:text-white transition-colors">
                Pricing
              </Link>
              <Link to="/privacy" data-cursor="hover" className="hover:text-white transition-colors">
                Privacy
              </Link>
              <Link to="/terms" data-cursor="hover" className="hover:text-white transition-colors">
                Terms
              </Link>
            </div>
          </div>
        </footer>

      </div>
    </PageTransition>
  );
}
