import { useState } from 'react';
import { Moon, Sun } from 'lucide-react';
export { Button, Input, Skeleton } from './components/ui/controls';
import { Button } from './components/ui/controls';
export function Brand() {
  const [logo, set] = useState(true);
  return <strong className="brand">{logo && <img alt="" src="/brand/logo.png" onError={() => set(false)} />}<span>Bom<span>Clique</span></span></strong>;
}
export function Theme() {
  const [dark, set] = useState(document.documentElement.classList.contains('dark'));
  return <Button title="Alternar tema" onClick={() => {
    document.documentElement.classList.toggle('dark');
    localStorage.theme = dark ? 'light' : 'dark';
    set(!dark);
  }}>{dark ? <Sun /> : <Moon />}</Button>;
}
export async function api<T = unknown>(path: string, data?: unknown): Promise<T> {
  const r = await fetch('/api/' + path, data === undefined ? {} : {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(data)
  });
  const value = await r.json();
  if (!r.ok) {
    if (r.status === 401 && !path.startsWith('auth/') && path !== 'orgs') location.reload();
    const detail = value && typeof value === 'object'
      ? ('error' in value && value.error) || ('message' in value && value.message)
      : undefined;
    throw Error(typeof detail === 'string' && detail ? detail : 'Não foi possível concluir.');
  }
  return value as T;
}
export type Org = {
  id: string;
  name: string;
  role: string;
};
export type Context = {
  org: Org;
  local: boolean;
  run: (fn: () => Promise<void>, success?: string) => void;
};
export const modes = {
  ai: 'Atendimento IA',
  human: 'Humano',
  closed: 'Encerrada'
};
export type Mode = keyof typeof modes;
export function Avatar({
  name
}: {
  name: string;
}) {
  return <span className="avatar">{name.split(' ').slice(0, 2).map(w => w[0]).join('')}</span>;
}
