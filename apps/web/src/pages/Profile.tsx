import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/hooks';
import { ErrorBox, Loading, PageTitle, Section } from '../components/ui';

interface ProfileData {
  name: string;
  bio: string;
  createdAt: string;
  cosmetics: {
    id: string;
    name: string;
    kind: string;
    description: string;
    oneOfOne: boolean;
    equipped: boolean;
  }[];
  achievements: string[];
  current: {
    role: string;
    guildName: string | null;
    guildTag: string | null;
    actionsCompleted: number;
    componentsCrafted: number;
  } | null;
  hallOfFame: { kind: string; role: string | null }[];
}

export function Profile() {
  const { name = '' } = useParams();
  const q = useQuery({
    queryKey: ['profile', name],
    queryFn: () => api.get<ProfileData>(`/api/public/players/${encodeURIComponent(name)}`),
  });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const p = q.data!;
  const title = p.cosmetics.find((c) => c.equipped && c.kind === 'title');
  return (
    <div className="space-y-4">
      <PageTitle
        title={p.name}
        sub={
          <>
            {title && <span className="text-gold-400">{title.name} · </span>}Playing since{' '}
            {new Date(p.createdAt).toLocaleDateString()}
          </>
        }
      />
      {p.bio && <p className="card whitespace-pre-line text-parchment-300">{p.bio}</p>}
      {p.current && (
        <Section title="This season">
          <p className="text-sm">
            {p.current.role}
            {p.current.guildName && (
              <>
                {' '}
                in{' '}
                <span className="text-gold-400">
                  [{p.current.guildTag}] {p.current.guildName}
                </span>
              </>
            )}
          </p>
          <p className="text-sm text-mist-400">
            {p.current.actionsCompleted} actions · {p.current.componentsCrafted} components forged
          </p>
        </Section>
      )}
      <Section title="Honours">
        {p.hallOfFame.length === 0 && p.cosmetics.length === 0 ? (
          <p className="text-sm text-mist-500">None yet.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {p.hallOfFame.map((h, i) => (
              <li key={i} className="chip border-gold-400 text-gold-400">
                {h.kind === 'winner' ? '★ Relic winner' : 'Contributor'}
              </li>
            ))}
            {p.cosmetics.map((c) => (
              <li key={c.id} className="chip" title={c.description}>
                {c.name}
                {c.oneOfOne && ' (1 of 1)'}
              </li>
            ))}
          </ul>
        )}
      </Section>
      {p.achievements.length > 0 && (
        <Section title="Achievements">
          <ul className="flex flex-wrap gap-2">
            {p.achievements.map((a) => (
              <li key={a} className="chip">
                {a.replace(/_/g, ' ')}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
