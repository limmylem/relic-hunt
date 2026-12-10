/**
 * Pure order-book matching with price-time priority. The server loads resting
 * orders (locked FOR UPDATE), calls `matchOrder`, then applies the fills
 * through the ledger. Fills always execute at the resting (maker) order's price.
 */
export type Side = 'buy' | 'sell';

export interface BookOrder {
  id: string;
  playerId: string;
  side: Side;
  price: number;
  /** Remaining quantity. */
  qty: number;
  createdAt: Date;
}

export interface IncomingOrder {
  playerId: string;
  side: Side;
  price: number;
  qty: number;
}

export interface Fill {
  makerOrderId: string;
  makerPlayerId: string;
  qty: number;
  price: number;
}

export interface MatchResult {
  fills: Fill[];
  remaining: number;
}

/** Sort resting orders on the opposite side into priority order. */
export function sortBook(orders: BookOrder[], makerSide: Side): BookOrder[] {
  return [...orders].sort((a, b) => {
    if (a.price !== b.price) return makerSide === 'sell' ? a.price - b.price : b.price - a.price;
    if (a.createdAt.getTime() !== b.createdAt.getTime())
      return a.createdAt.getTime() - b.createdAt.getTime();
    return a.id < b.id ? -1 : 1;
  });
}

const crosses = (incoming: IncomingOrder, maker: BookOrder): boolean =>
  incoming.side === 'buy' ? maker.price <= incoming.price : maker.price >= incoming.price;

/**
 * Match `incoming` against `book` (orders on the opposite side, any order).
 * Self-trades are skipped (the player's own resting orders are not hit).
 */
export function matchOrder(incoming: IncomingOrder, book: BookOrder[]): MatchResult {
  const makerSide: Side = incoming.side === 'buy' ? 'sell' : 'buy';
  const sorted = sortBook(
    book.filter((o) => o.side === makerSide && o.qty > 0),
    makerSide,
  );
  const fills: Fill[] = [];
  let remaining = incoming.qty;
  for (const maker of sorted) {
    if (remaining <= 0) break;
    if (!crosses(incoming, maker)) break;
    if (maker.playerId === incoming.playerId) continue;
    const qty = Math.min(remaining, maker.qty);
    fills.push({ makerOrderId: maker.id, makerPlayerId: maker.playerId, qty, price: maker.price });
    remaining -= qty;
  }
  return { fills, remaining };
}

/** Fee on gross proceeds, rounded down so tiny trades are not over-charged. */
export function marketFee(gross: number, rate: number): number {
  return Math.floor(gross * rate);
}
