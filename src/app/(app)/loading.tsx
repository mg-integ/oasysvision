/** Shown at once while a page's live data loads, so moving between pages feels immediate. */
export default function Loading() {
  return (
    <div className="skeleton" role="status" aria-label="Loading">
      <i style={{ height: 30, width: 220 }} />
      <i style={{ height: 88 }} />
      <i style={{ height: 320 }} />
    </div>
  );
}
