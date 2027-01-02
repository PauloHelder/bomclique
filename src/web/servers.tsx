import { useEffect, useState } from 'react';
import { Plus, Server } from 'lucide-react';
import { Badge, Offcanvas } from './components/ui/patterns';
import { api, Button, Input } from './ui';

type Host = {
  id: string;
  name: string;
  origin: string;
  status: string;
  version: number;
  used: number;
  grants: string[];
};
type Registry = { admin: boolean; servers: Host[]; organizations: { id: string; name: string }[] };
const states: Record<string, string> = {
  pending: 'A aguardar aprovação',
  approved: 'Aprovado',
  disabled: 'Desactivado',
  legacy: 'Configuração anterior',
};

export function Servers({ base, onChange }: { base: string; onChange?: () => Promise<void> }) {
  const [registry, set] = useState<Registry>(),
    [editing, edit] = useState<Host | null>(),
    [error, fail] = useState(''),
    [busy, lock] = useState(false);
  const load = async () => set(await api<Registry>(base + 'servers'));
  useEffect(() => {
    load().catch((e) => fail(e.message));
  }, [base]);
  async function save(action: string, host?: Host, data?: object) {
    if (busy) return;
    lock(true);
    fail('');
    try {
      await api(base + 'servers', { action, id: host?.id, version: host?.version, ...data });
      edit(undefined);
      await load();
      await onChange?.();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      lock(false);
    }
  }
  const alert = error && (
    <p className="error" role="alert">
      {error}
    </p>
  );
  return (
    <section className="card stack mb-4">
      <div className="line">
        <h2>Servidores Evolution</h2>
        {registry?.admin && (
          <Button
            className="primary"
            onClick={() => {
              fail('');
              edit(null);
            }}
          >
            <Plus />
            Cadastrar servidor
          </Button>
        )}
      </div>
      {editing === undefined && alert}
      {registry && (
        <>
          <p>
            {registry.admin
              ? 'Cadastre o endereço, seleccione as organizações e aprove o servidor numa etapa separada.'
              : 'A plataforma gere os endereços autorizados para esta organização.'}
          </p>
          {!registry.servers.length && <p>Nenhum servidor disponível.</p>}
          {registry.servers.map((s) => (
            <article key={s.id} className="stack border-t pt-4">
              <div className="line">
                <Server />
                <strong className="truncate">{s.name}</strong>
                <Badge active={s.status === 'approved'}>{states[s.status]}</Badge>
              </div>
              <p className="break-all">{s.origin}</p>
              {registry.admin && (
                <>
                  <p>
                    {registry.organizations
                      .filter((o) => s.grants.includes(o.id))
                      .map((o) => o.name)
                      .join(' · ') || 'Sem organizações autorizadas'}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      disabled={busy}
                      onClick={() => {
                        fail('');
                        edit(s);
                      }}
                    >
                      Editar
                    </Button>
                    <Button
                      className="outlineBtn"
                      disabled={busy || !s.grants.length}
                      onClick={() =>
                        confirm(
                          'Confirma que controla ou confia neste servidor HTTPS e autoriza o envio das chaves das instâncias para ' +
                            s.origin +
                            '?',
                        ) && save('approve', s)
                      }
                    >
                      {s.status === 'approved' ? 'Revalidar DNS' : 'Aprovar servidor'}
                    </Button>
                    {s.status !== 'disabled' && (
                      <Button
                        disabled={busy}
                        onClick={() => confirm('Suspender as ligações deste servidor?') && save('disable', s)}
                      >
                        Desactivar
                      </Button>
                    )}
                    {!s.used && (
                      <Button
                        disabled={busy}
                        onClick={() => confirm('Eliminar este registo sem canais?') && save('delete', s)}
                      >
                        Eliminar
                      </Button>
                    )}
                  </div>
                </>
              )}
            </article>
          ))}
          {editing !== undefined && (
            <Offcanvas
              locked={busy}
              close={() => edit(undefined)}
              title={editing ? 'Editar servidor' : 'Cadastrar servidor'}
            >
              <form
                onSubmit={(ev) => {
                  ev.preventDefault();
                  const d = new FormData(ev.currentTarget);
                  save(editing ? 'edit' : 'add', editing ?? undefined, {
                    name: d.get('name'),
                    origin: d.get('origin'),
                    grants: d.getAll('org'),
                  });
                }}
              >
                <fieldset disabled={busy}>
                  {alert}
                  <label>
                    Nome
                    <Input required name="name" maxLength={80} defaultValue={editing?.name} />
                  </label>
                  <label>
                    URL HTTPS
                    <Input
                      type="url"
                      required
                      name="origin"
                      placeholder="https://evolution.exemplo.com"
                      readOnly={!!editing?.used}
                      defaultValue={editing?.origin}
                    />
                  </label>
                  {!!editing?.used && <p>O endereço está fixo porque já tem canais associados.</p>}
                  <h3>Organizações autorizadas</h3>
                  {registry.organizations.map((o) => (
                    <label key={o.id}>
                      <input
                        name="org"
                        type="checkbox"
                        value={o.id}
                        defaultChecked={editing ? editing.grants.includes(o.id) : base === 'o/' + o.id + '/'}
                      />{' '}
                      {o.name} · {o.id}
                    </label>
                  ))}
                  <p>Guardar deixa o servidor pendente e suspende as ligações até à aprovação.</p>
                </fieldset>
                <footer>
                  <Button type="button" disabled={busy} onClick={() => edit(undefined)}>
                    Cancelar
                  </Button>
                  <Button disabled={busy} className="primary">
                    Guardar
                  </Button>
                </footer>
              </form>
            </Offcanvas>
          )}
        </>
      )}
    </section>
  );
}
