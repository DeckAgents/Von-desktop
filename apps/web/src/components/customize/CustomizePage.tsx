import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { usePrimaryEnvironmentId } from "../../state/environments";
import { PageHeading, PageShell, PillTabs, SearchField } from "../page-kit";
import { ConnectorsTab } from "./ConnectorsTab";
import { SkillsTab } from "./SkillsTab";

export type CustomizeTab = "connectors" | "skills";

export interface CustomizeSearch {
  readonly tab?: CustomizeTab;
}

export function CustomizePage() {
  const search = useSearch({ from: "/_chat/customize" });
  const navigate = useNavigate();
  const gt = useGT();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const activeTab: CustomizeTab = search.tab === "skills" ? "skills" : "connectors";

  const [searchQuery, setSearchQuery] = useState("");

  const setTab = (tab: CustomizeTab) => {
    setSearchQuery("");
    void navigate({
      to: "/customize",
      search: { tab },
      replace: true,
    });
  };

  return (
    <PageShell title={<T>Plugins</T>}>
      <div className="flex flex-col gap-3">
        <PageHeading
          title={activeTab === "skills" ? <T>Skills</T> : <T>Plugins</T>}
          right={
            <PillTabs
              options={[
                { value: "connectors", label: <T>Connectors</T> },
                { value: "skills", label: <T>Skills</T> },
              ]}
              value={activeTab}
              onChange={setTab}
            />
          }
        />

        <SearchField
          placeholder={
            activeTab === "connectors" ? gt("Search connectors...") : gt("Search skills...")
          }
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
      </div>

      {!primaryEnvironmentId ? (
        <div className="py-12 text-center text-muted-foreground text-sm">
          <T>Connect to a Von environment to manage plugins and skills.</T>
        </div>
      ) : activeTab === "connectors" ? (
        <ConnectorsTab environmentId={primaryEnvironmentId} searchQuery={searchQuery} />
      ) : (
        <SkillsTab environmentId={primaryEnvironmentId} searchQuery={searchQuery} />
      )}
    </PageShell>
  );
}
