export default function Loading() {
  return (
    <main className="mx-auto max-w-6xl space-y-4 px-4 py-6">
      <div className="mb-1">
        <span className="skel block h-9 w-40 rounded-md" />
        <span className="skel mt-3 block h-3.5 w-96 max-w-full rounded-md" />
      </div>
      <div className="card overflow-hidden"><span className="skel block h-[420px] w-full rounded-none" /></div>
      <div className="card overflow-hidden"><span className="skel block h-[320px] w-full rounded-none" /></div>
    </main>
  );
}
