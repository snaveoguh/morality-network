// Merge wallet and anonymous comments into one list in time order (§2g).
// Both inputs are already oldest-first. A wallet item whose timestamp hasn't
// loaded yet stays where it is relative to its wallet neighbours.

export type Timed<T> = { item: T; time: number | undefined };

export function mergeByTime<A, B>(
  wallet: Array<Timed<A>>,
  anon: Array<Timed<B>>,
): Array<{ kind: "wallet"; item: A } | { kind: "anon"; item: B }> {
  const out: Array<{ kind: "wallet"; item: A } | { kind: "anon"; item: B }> = [];
  let i = 0;
  let j = 0;
  while (i < wallet.length || j < anon.length) {
    if (j >= anon.length) {
      out.push({ kind: "wallet", item: wallet[i++].item });
    } else if (i >= wallet.length) {
      out.push({ kind: "anon", item: anon[j++].item });
    } else {
      const wt = wallet[i].time;
      const at = anon[j].time ?? Number.POSITIVE_INFINITY;
      if (wt === undefined || wt <= at) out.push({ kind: "wallet", item: wallet[i++].item });
      else out.push({ kind: "anon", item: anon[j++].item });
    }
  }
  return out;
}
