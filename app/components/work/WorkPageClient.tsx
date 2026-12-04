import Link from "next/link";
import Image from "next/image";
import { ArrowRight, ArrowUpRight, Github } from "lucide-react";
import { EXAMPLE_SOURCE } from "@/lib/portfolio-examples";
import { CALMER_HELP_ACTION, CALMER_VISIT_ACTION } from "@/lib/calmer-public";

const layers = [
  [
    "Interface",
    "Responsive React components, accessible controls, navigation, and recoverable form states.",
    "app/components",
  ],
  [
    "Application",
    "Next.js route handlers, input validation, structured responses, and error handling.",
    "app/app/api",
  ],
  [
    "Data & access",
    "Postgres migrations, Supabase authentication, and owner-scoped access policies.",
    "supabase/migrations",
  ],
  [
    "Verification",
    "Unit, API, accessibility, and browser tests, with written release evidence.",
    "app/__tests__",
  ],
] as const;

const visitIdeas = [
  {
    title: "Organize a space and make it easier to use",
    detail: "Sort a closet or storage area, then set up a simple digital inventory you can keep updating.",
  },
  {
    title: "Get a home office working",
    detail: "Assemble a desk, organize the supplies, and get the computer and printer working together.",
  },
  {
    title: "Make progress on a personal project",
    detail: "Sort photos or files together, then discuss a simple website update or another useful next step.",
  },
] as const;

export default function WorkPageClient() {
  return (
    <main id="main-content" className="pf-page">
      <section className="pf-page-intro pf-wrap">
        <p className="pf-eyebrow">
          <span /> CALMER Home Services
        </p>
        <h1>
          Visit ideas.
          <br />
          <em>Make it your own.</em>
        </h1>
        <p className="pf-lead">
          Bring the tasks that matter to you. Mix practical help and tech support,
          or make progress on one project. We agree on what fits before confirming a visit.
        </p>
        <div className="pf-actions">
          <Link href={CALMER_VISIT_ACTION.href} className="pf-button pf-button--green">
            {CALMER_VISIT_ACTION.label} <ArrowRight size={17} aria-hidden="true" />
          </Link>
          <Link href="/services" className="pf-text-link">See services</Link>
        </div>
      </section>
      <section className="pf-feature-section pf-wrap" aria-labelledby="visit-ideas-title">
        <div className="pf-section-heading">
          <div>
            <p className="pf-eyebrow">Sample visit ideas</p>
            <h2 id="visit-ideas-title">What fits into one visit?</h2>
          </div>
          <p>These ideas show how tasks can fit together. They are not completed customer projects.</p>
        </div>
        <div className="pf-example-cards">
          {visitIdeas.map(({ title, detail }) => (
            <div className="pf-example-card" key={title}>
              <div className="pf-card-copy">
                <h3>{title}</h3>
                <p>{detail}</p>
              </div>
            </div>
          ))}
        </div>
        <div className="pf-actions">
          <Link href="/pricing" className="pf-text-link">Estimate visit time and cost</Link>
          <Link href="/how-it-works" className="pf-text-link">See how visits work</Link>
        </div>
      </section>
      <section className="pf-bottom-cta pf-wrap">
        <p className="pf-eyebrow">Continue exploring</p>
        <h2>
          What would make
          <br />
          <em>your day easier?</em>
        </h2>
        <div className="pf-actions">
          <Link href={CALMER_VISIT_ACTION.href} className="pf-button pf-button--green">
            {CALMER_VISIT_ACTION.label} <ArrowRight size={17} aria-hidden="true" />
          </Link>
          <Link href={CALMER_HELP_ACTION.href} className="pf-text-link">
            {CALMER_HELP_ACTION.label}
          </Link>
        </div>
      </section>
      <div className="pf-wrap calmer-faq">
        <details id="case-studies">
          <summary>Earlier technical portfolio (optional)</summary>
          <section
            className="pf-work-case"
            aria-labelledby="project-title"
          >
            <article id="needthisdone">
              <div className="pf-case-identity">
                <div>
                  <p className="pf-mono">TECHNICAL WORK YOU CAN TRY</p>
                  <h2 id="project-title">NeedThisDone</h2>
                </div>
                <div className="pf-case-tags">
                  <span>Independent project</span>
                  <span>Ongoing</span>
                  <span>Source available</span>
                </div>
              </div>
              <div className="pf-case-image">
                <div className="pf-window-bar">
                  <span />
                  <span />
                  <span />
                  <p>needthisdone / working examples</p>
                </div>
                <div className="studio-browser-image">
                  <Image
                    src="/images/work/portfolio-examples.webp"
                    alt="The working examples page, showing the interactive React task board and its accessible controls"
                    width={1440}
                    height={1000}
                    sizes="(min-width: 1200px) 1100px, 100vw"
                    unoptimized
                  />
                </div>
              </div>
              <div className="pf-case-overview">
                <div>
                  <h3>What I built</h3>
                  <p>
                    NeedThisDone is my own project. It connects a public website with
                    sign-in and saved records. Try the demos to see a few pieces in action.
                  </p>
                </div>
                <div>
                  <h3>My contribution</h3>
                  <p>
                    Independent design and development, using AI-assisted tools to
                    investigate, implement, and verify changes. The repository
                    records the implementation and checks.
                  </p>
                </div>
                <div>
                  <h3>Current scope</h3>
                  <p>
                    The working demos are separate from CALMER bookings. The separate agent-execution experiment is paused; a complete live worker workflow remains unproven.
                  </p>
                </div>
              </div>
              <div className="pf-actions">
                <Link href="/examples" className="pf-text-link">
                  Try the technical examples <ArrowUpRight size={17} aria-hidden="true" />
                </Link>
                <a
                  href="https://github.com/AbeJitsu/Need_This_Done"
                  className="pf-text-link"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Github size={17} aria-hidden="true" /> Open the code
                </a>
              </div>
              <div className="pf-case-stack">
                {[
                  "React",
                  "Next.js",
                  "TypeScript",
                  "Supabase",
                  "PostgreSQL",
                  "Vitest",
                  "Playwright",
                ].map((item) => (
                  <span key={item}>{item}</span>
                ))}
              </div>
            </article>
          </section>
          <section
            className="pf-code-section"
            aria-labelledby="layers-heading"
          >
            <div className="pf-section-heading">
              <div>
                <p className="pf-eyebrow">Follow the implementation</p>
                <h2 id="layers-heading">
                  From the screen
                  <br />
                  <em>to the source.</em>
                </h2>
              </div>
              <p>
                Explore a layer directly. Database and private-workflow code is
                available for review; public examples identify their own execution
                and storage boundaries.
              </p>
            </div>
            <div className="pf-code-grid">
              {layers.map(([title, description, path], index) => (
                <a
                  key={title}
                  href={EXAMPLE_SOURCE + "/" + path}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span className="pf-mono">
                    0{index + 1} / <ArrowUpRight size={17} aria-hidden="true" />
                  </span>
                  <h3>{title}</h3>
                  <p>{description}</p>
                  <code>{path}</code>
                </a>
              ))}
            </div>
          </section>
          <section className="pf-work-context">
            <div>
              <p className="pf-eyebrow">Related experience</p>
              <h2>
                Content workflows
                <br />
                <em>and technical support.</em>
              </h2>
            </div>
            <div>
              <p>
                At Acadio, my work included content conversion, validation, and
                migration tooling. That employer’s implementation belongs in my
                experience history; the inspectable project here is NeedThisDone.
              </p>
              <Link href="/about" className="pf-text-link">
                Meet Abe{" "}
                <ArrowRight size={17} aria-hidden="true" />
              </Link>
              <Link href="/system" className="pf-quiet-link">
                Background on the paused system experiment
              </Link>
            </div>
          </section>
        </details>
      </div>
    </main>
  );
}
