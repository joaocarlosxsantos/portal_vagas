import "../../auth.css";

const SKELETON_IDS = [1, 2, 3, 4, 5] as const;

export default function CandidaturasLoading() {
  return (
    <main className="portal-page-main">
      <div className="container">
        <div
          className="jobs-cards-list"
          role="status"
          aria-busy="true"
          aria-label="Carregando suas candidaturas"
        >
          <span className="visually-hidden">
            Carregando suas candidaturas...
          </span>
          {SKELETON_IDS.map((cardId) => (
            <div key={cardId} className="t-skel" data-state="loading">
              <div className="t-skel-skeleton is-pulsing" aria-hidden="true">
                <div className="t-skel-bar t-skel-bar--title" />
                <div className="t-skel-bar t-skel-bar--meta" />
                <div className="t-skel-bar t-skel-bar--tags" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
