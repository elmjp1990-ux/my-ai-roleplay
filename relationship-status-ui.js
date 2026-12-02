(function () {
  const render = (session, chip) => {
    const stage = String(session.encounterRelationshipStage || "first_meeting");
    const status = String(session.encounterRelationshipStatus || "single");
    chip.innerHTML = window.PoyozzAffinityUI?.render(
      session.encounterAffinity, stage, "encounter", status
    ) || "";
    const stageLabel = window.PoyozzAffinityUI?.labels?.[stage] || "陌生人";
    const statusLabel = window.PoyozzAffinityUI?.statusLabels?.[status] || "";
    chip.setAttribute("role", "status");
    chip.setAttribute("aria-label", "目前關係：" + stageLabel + (statusLabel ? "（" + statusLabel + "）" : ""));
  };

  window.PoyozzRelationshipStatusUI = {
    hydrateEncounterChip(session, chip) {
      if (!session?.id || !chip) return;
      render(session, chip);
      if (chip.dataset.relationshipStatusSessionId === String(session.id)) return;
      chip.dataset.relationshipStatusSessionId = String(session.id);
      const client = window.mySupabase;
      if (!client?.rpc) return;
      void client.rpc("get_relationship_status", { p_session_id: session.id }).then(result => {
        const row = Array.isArray(result?.data) ? result.data[0] : result?.data;
        if (result?.error || !row || !chip.isConnected ||
            chip.dataset.relationshipStatusSessionId !== String(session.id)) return;
        session.encounterAffinity = Number.isInteger(row.affinity) ? row.affinity : session.encounterAffinity;
        session.encounterRelationshipStage = String(row.relationship_stage || session.encounterRelationshipStage || "first_meeting");
        session.encounterRelationshipStatus = String(row.relationship_status || "single");
        session.encounterRelationshipEvents = Array.isArray(row.events) ? row.events : [];
        render(session, chip);
      }).catch(error => console.warn("Encounter relationship status read failed:", error?.message || error));
    },
  };
})();
