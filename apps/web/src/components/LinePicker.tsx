import { useState } from 'react';
import { useItems } from '../lib/hooks';
import type { Inventory } from '../lib/types';
import { ItemLabel } from './ui';

export type Line = { itemKey: string; qty: number } | { instanceId: string; itemKey: string };

/** Builds a list of trade lines: stacks by quantity, or specific unique items. */
export function LinePicker({
  label,
  lines,
  onChange,
  inventory,
  max = 10,
}: {
  label: string;
  lines: Line[];
  onChange: (l: Line[]) => void;
  inventory?: Inventory;
  max?: number;
}) {
  const items = useItems();
  const [key, setKey] = useState('');
  const [qty, setQty] = useState('1');
  const options = inventory
    ? [
        ...inventory.stacks.map((s) => ({
          value: `s:${s.itemKey}`,
          label: `${items.name(s.itemKey)} (${s.qty})`,
        })),
        ...(inventory.gold > 0 ? [{ value: 's:gold', label: `Gold (${inventory.gold})` }] : []),
        ...inventory.instances.map((i) => ({
          value: `i:${i.id}:${i.itemKey}`,
          label: `${items.name(i.itemKey)} (unique, ${Math.round(i.condition)}%)`,
        })),
      ]
    : [
        { value: 's:gold', label: 'Gold' },
        ...[...items.map.values()]
          .filter((i) => i.tier < 4)
          .map((i) => ({ value: i.stackable ? `s:${i.key}` : `u:${i.key}`, label: i.name })),
      ];
  const add = () => {
    if (!key || lines.length >= max) return;
    const [kind, a, b] = key.split(':') as [string, string, string?];
    if (kind === 'i') onChange([...lines, { instanceId: a, itemKey: b! }]);
    else if (kind === 'u') onChange([...lines, { itemKey: a, qty: 1 }]);
    else onChange([...lines, { itemKey: a, qty: Math.max(1, Number(qty) || 1) }]);
    setKey('');
  };
  return (
    <fieldset>
      <legend className="label">{label}</legend>
      <ul className="mb-2 space-y-1 text-sm">
        {lines.map((l, i) => (
          <li key={i} className="flex justify-between">
            <ItemLabel itemKey={l.itemKey} qty={'qty' in l ? l.qty : undefined} />
            <button
              type="button"
              className="text-xs text-ember-500"
              onClick={() => onChange(lines.filter((_, j) => j !== i))}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <select
          className="input flex-1"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          aria-label={`${label}: item`}
        >
          <option value="">Choose…</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {!key.startsWith('i:') && (
          <input
            className="input w-20"
            inputMode="numeric"
            value={qty}
            onChange={(e) => setQty(e.target.value.replace(/\D/g, ''))}
            aria-label={`${label}: quantity`}
          />
        )}
        <button type="button" className="btn-ghost" onClick={add} disabled={!key}>
          Add
        </button>
      </div>
    </fieldset>
  );
}

/** API shape: unique lines send only the instance id (or item key and qty 1 when requesting a component by type). */
export const toApi = (l: Line) =>
  'instanceId' in l ? { instanceId: l.instanceId } : { itemKey: l.itemKey, qty: l.qty };
