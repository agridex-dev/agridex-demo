import { useCallback, useEffect, useState } from "react";

// Live picture from the demo backend, pushed over Server-Sent Events (GET /api/stream).
// The browser reconnects by itself; while it can't, `link` is "lost" and the last
// numbers stay on screen. Returns { snapshot, link, reset }.
export function useLiveCounter() {
  const [snapshot, setSnapshot] = useState(null);
  const [link, setLink] = useState("connecting"); // connecting | live | lost

  useEffect(() => {
    const source = new EventSource("/api/stream");
    source.onmessage = (event) => {
      try {
        setSnapshot(JSON.parse(event.data));
        setLink("live");
      } catch {
        // A cut-off message: the next one arrives within 250 ms.
      }
    };
    source.onerror = () => setLink("lost");
    return () => source.close();
  }, []);

  const reset = useCallback(async () => {
    try {
      const res = await fetch("/api/reset", { method: "POST" });
      if (res.ok) setSnapshot(await res.json());
    } catch {
      setLink("lost");
    }
  }, []);

  return { snapshot, link, reset };
}
