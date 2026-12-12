const profiles = {
  Abe: 'Everyday help, home organization and technology. We’ll agree on the task together.',
  Andrea: 'Organization and practical home support, subject to availability and agreement.',
} as const;

/** The same first-name descriptions for the protected quote and local demo.
 * Render in no-send rehearsal paths only, not ordinary intake or marketing. */
export default function FictionalVisitHelperProfiles() {
  return <details className="demo-helper-profiles">
    <summary>Meet the helpers</summary>
    <div className="grid gap-2" aria-label="Sample helper profiles">
      {Object.entries(profiles).map(([name, description]) => <article key={name} className="rounded border p-3">
        <strong>{name}</strong>
        <p>{description}</p>
      </article>)}
      <p className="text-sm">You can request both when two helpers would be useful. Preferences aren’t guaranteed.</p>
    </div>
  </details>;
}
