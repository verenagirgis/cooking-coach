import { useEffect, useState } from "react";
import { createSession, loadSession, type Created } from "./api.ts";
import { Cooking } from "./Cooking.tsx";
import { Start } from "./Start.tsx";

const KEY = "cooking-coach-session";

export function App() {
  const [current, setCurrent] = useState<Created | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(() => sessionStorage.getItem(KEY) !== null);

  // A refresh mid-recipe should not lose the place or the timers.
  useEffect(() => {
    const id = sessionStorage.getItem(KEY);
    if (!id) return;
    loadSession(id)
      .then((loaded) => setCurrent({ ...loaded, id, warnings: [] }))
      .catch(() => {
        sessionStorage.removeItem(KEY);
        setNotice("Your last cooking session has ended. Add the recipe again to restart it.");
      })
      .finally(() => setRestoring(false));
  }, []);

  if (restoring) return null;
  if (!current) {
    return <Start notice={notice} onCreate={async (input) => {
      const created = await createSession(input);
      sessionStorage.setItem(KEY, created.id);
      setNotice(null);
      setCurrent(created);
    }} />;
  }
  return <Cooking key={current.id} id={current.id} initial={current} warnings={current.warnings} onLeave={(message) => {
    sessionStorage.removeItem(KEY);
    setNotice(message ?? null);
    setCurrent(null);
  }} />;
}
