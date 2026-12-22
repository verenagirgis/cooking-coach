import { useState, type FormEvent } from "react";

type Input = { text: string } | { url: string } | { sample: true };
const asUrl = (s: string) => (/^https?:\/\/\S+$/i.test(s) ? s : /^[\w-]+(\.[\w-]+)+\/\S*$/.test(s) ? `https://${s}` : null);

export function Start({ notice, onCreate }: { notice: string | null; onCreate(input: Input): Promise<void> }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async (input: Input) => {
    setBusy(true);
    setError(null);
    try {
      await onCreate(input);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = value.trim();
    const url = asUrl(text);
    void create(url ? { url } : { text });
  };

  return (
    <main className="start">
      <h1>What are you cooking?</h1>
      <p className="lede">Paste a recipe or a link. Then put the phone down and cook by voice.</p>
      {notice && <p className="notice">{notice}</p>}
      <form onSubmit={submit}>
        <label htmlFor="recipe">Recipe text or link</label>
        <textarea id="recipe" rows={9} value={value} onChange={(e) => setValue(e.target.value)} disabled={busy}
          placeholder={"https://…\n\nor the ingredients and steps"} />
        {error && <p className="problem" role="alert">{error}</p>}
        <div className="row">
          <button className="primary" disabled={busy || !value.trim()}>{busy ? "Reading the recipe…" : "Start cooking"}</button>
          <button type="button" className="quiet" disabled={busy} onClick={() => void create({ sample: true })}>Use the sample recipe</button>
        </div>
        {busy && <p className="hint" role="status">This usually takes several seconds.</p>}
      </form>
    </main>
  );
}
