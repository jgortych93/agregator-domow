import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { useLoad } from "./api.ts";
import type { SourceInfo } from "./api.ts";
import { GroupList, GroupPage } from "./Groups.tsx";
import { MergeBar } from "./merge.tsx";
import { OfferPage } from "./OfferPage.tsx";
import { Review } from "./Review.tsx";
import { NewSearch, Results, SearchList } from "./Searches.tsx";
import { Settings } from "./Settings.tsx";
import "./style.css";
import "./theme.ts";
import { NotificationBell } from "./Updates.tsx";

const TABS = [["szukaj", "Szukaj"], ["wyszukiwania", "Zapisane"], ["grupy", "Grupy"], ["ustawienia", "Ustawienia"]] as const;

function App() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const onChange = () => { setHash(location.hash); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  const [, page = "szukaj", id, mode] = hash.split("/");
  const n = Number(id);
  const sources = useLoad<SourceInfo[]>("/api/sources");

  return (
    <>
      <nav>
        <span className="brand">🏠 Agregator domów</span>
        {TABS.map(([path, label]) => <a key={path} href={`#/${path}`} aria-current={page === path ? "page" : undefined}>{label}</a>)}
        <NotificationBell />
        <MergeBar label={(sid) => sources.data?.find((s) => s.id === sid)?.label ?? sid} />
      </nav>
      <main>
        {page === "wyszukiwania" ? (n ? <Results key={n} id={n} /> : <SearchList />)
          : page === "grupy" ? (!n ? <GroupList /> : mode === "po-kolei" ? <Review key={n} id={n} /> : <GroupPage key={n} id={n} />)
          : page === "oferty" && n ? <OfferPage key={n} id={n} />
          : page === "ustawienia" ? <Settings />
          : <NewSearch />}
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
