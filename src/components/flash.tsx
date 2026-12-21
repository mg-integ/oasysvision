export async function Flash({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const error = typeof sp.error === "string" ? sp.error : null;
  const ok = typeof sp.ok === "string" ? sp.ok : null;
  return (
    <>
      {error && <div className="flash error">{error}</div>}
      {ok && <div className="flash ok">{ok}</div>}
    </>
  );
}
