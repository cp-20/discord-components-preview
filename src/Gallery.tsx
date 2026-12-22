import { presetKinds, presets, type PresetKind } from "./presets";
import { Example } from "./Example";

const leads: Record<PresetKind, string> = {
  v2: "Requires flags: 32768 (IS_COMPONENTS_V2). Build the entire message from Containers, Sections, Media Galleries, buttons, and select menus in any order.",
  classic: "Combines content, up to 10 embeds, and up to 5 Action Rows. This is the standard format used by most bots and webhooks.",
  modal: "An interaction response of type 9 that opens a form. Color Pickers are only available here, inside a Label.",
};

export function Gallery({ theme, onOpen, onInteract }: { theme: "dark" | "light"; onOpen: (hash: string) => void; onInteract: (t: string) => void }) {
  return (
    <div class="page">
      <header class="page-head">
        <h1>Gallery</h1>
        <p>Rendered examples of classic messages, Components V2 layouts, and modals. Open any example in the editor to customize it.</p>
      </header>
      {presetKinds.map((g) => (
        <section key={g.kind} class="page-section" aria-labelledby={`g-${g.kind}`}>
          <div class="section-head">
            <h2 id={`g-${g.kind}`}>{g.title}</h2>
            <p>{leads[g.kind]}</p>
          </div>
          <div class="example-grid">
            {presets
              .filter((p) => p.kind === g.kind)
              .map((p) => (
                <Example key={p.id} preset={p} theme={theme} onOpen={onOpen} onInteract={onInteract} />
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}
