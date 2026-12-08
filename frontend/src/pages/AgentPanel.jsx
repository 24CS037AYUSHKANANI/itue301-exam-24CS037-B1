function AgentPanel() {
  return (
    <section className="page-container">
      <div className="page-header">
        <h1>Agent Operations Panel</h1>
        <p className="subtitle">Manage parcel status transitions and dispatch hub availability.</p>
      </div>

      <div className="card">
        <h2>Parcel Status Updates</h2>
        <p className="subtitle">
          Parcel status update controls and hub operational toggles will be connected to the
          backend API in Phase 3.
        </p>
      </div>
    </section>
  );
}

export default AgentPanel;
