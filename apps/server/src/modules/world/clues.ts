import { and, eq, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { createRng, hiddenRecipeKeys, type SeasonIndex } from '@relic/engine';
import { ROLE_DEFS, type Recipe, type Role } from '@relic/shared';
import type { DbOrTx, Tx } from '../../db/tx';
import { clues, recipes } from '../../db/schema';
import { seasonDef, type SeasonRow } from '../seasons/service';

/** Human-readable clue text for a recipe. */
export function clueText(idx: SeasonIndex, r: Recipe): { title: string; body: string } {
  const name = idx.items.get(r.output)!.name;
  const role = r.role ? ROLE_DEFS[r.role as Role].name : 'anyone';
  const inputs = r.inputs.map((i) => `${i.qty} × ${idx.items.get(i.item)!.name}`).join(', ');
  return {
    title: `The secret of the ${name}`,
    body: `${/^[AEIOU]/.test(role) ? 'An' : 'A'} ${role} can make the ${name} from ${inputs}.`,
  };
}

/** Recipes already revealed to everyone, plus the player's private hints. */
export async function revealedFor(
  db: DbOrTx,
  seasonId: string,
  playerId: string | null,
): Promise<Set<string>> {
  const pub = await db
    .select({ output: recipes.output })
    .from(recipes)
    .where(and(eq(recipes.seasonId, seasonId), isNotNull(recipes.revealedAt)));
  const out = new Set(pub.map((r) => r.output));
  if (playerId) {
    const hints = await db
      .select({ r: clues.revealsRecipe })
      .from(clues)
      .where(
        and(
          eq(clues.seasonId, seasonId),
          eq(clues.playerId, playerId),
          isNotNull(clues.publishedAt),
        ),
      );
    for (const h of hints) if (h.r) out.add(h.r);
  }
  return out;
}

/** Pick a hidden recipe deterministically from the season seed and a salt. */
export async function pickHiddenRecipe(
  db: DbOrTx,
  season: SeasonRow,
  salt: string,
  exclude: Set<string> = new Set(),
): Promise<Recipe | null> {
  const { def } = seasonDef(season);
  const revealed = await revealedFor(db, season.id, null);
  const pool = hiddenRecipeKeys(def, revealed).filter((k) => !exclude.has(k));
  if (pool.length === 0) return null;
  // Prefer components' inputs first so clues help the race move forward.
  const key = createRng(`${season.seed}:clue:${salt}`).pick(pool);
  return def.recipes.find((r) => r.output === key)!;
}

/** Create and immediately publish a public clue revealing `recipe`. */
export async function publishAutoClue(
  tx: Tx,
  season: SeasonRow,
  recipe: Recipe,
  now: Date,
  kind = 'auto',
) {
  const { idx } = seasonDef(season);
  const text = clueText(idx, recipe);
  const [clue] = await tx
    .insert(clues)
    .values({
      seasonId: season.id,
      kind,
      ...text,
      revealsRecipe: recipe.output,
      publishAt: now,
      publishedAt: now,
    })
    .returning();
  await tx
    .update(recipes)
    .set({ revealedAt: now })
    .where(and(eq(recipes.seasonId, season.id), eq(recipes.output, recipe.output)));
  return clue!;
}

/** Publish scheduled clues that are due. Returns what was published. */
export async function publishDueClues(tx: Tx, season: SeasonRow, now: Date) {
  const due = await tx
    .select()
    .from(clues)
    .where(
      and(
        eq(clues.seasonId, season.id),
        isNull(clues.publishedAt),
        isNull(clues.playerId),
        lte(clues.publishAt, now),
      ),
    )
    .for('update', { skipLocked: true });
  for (const c of due) {
    await tx.update(clues).set({ publishedAt: now }).where(eq(clues.id, c.id));
    if (c.revealsRecipe)
      await tx
        .update(recipes)
        .set({ revealedAt: now })
        .where(
          and(
            eq(recipes.seasonId, season.id),
            eq(recipes.output, c.revealsRecipe),
            isNull(recipes.revealedAt),
          ),
        );
  }
  return due;
}

/** Public feed of published clues (hints are private). */
export async function publicClues(db: DbOrTx, seasonId: string, playerId: string | null = null) {
  return db
    .select({
      id: clues.id,
      title: clues.title,
      body: clues.body,
      kind: clues.kind,
      publishedAt: clues.publishedAt,
      private: sql<boolean>`${clues.playerId} is not null`,
    })
    .from(clues)
    .where(
      and(
        eq(clues.seasonId, seasonId),
        isNotNull(clues.publishedAt),
        playerId
          ? or(isNull(clues.playerId), eq(clues.playerId, playerId))
          : isNull(clues.playerId),
        ne(clues.kind, 'draft'),
      ),
    )
    .orderBy(sql`${clues.publishedAt} desc`)
    .limit(100);
}
