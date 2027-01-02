import { Servers } from './servers';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MessageCircle, Send, Smile } from 'lucide-react';
import { api, Button, Input } from './ui';
import { Badge, Select, Offcanvas } from './components/ui/patterns';

export function MessageBar({
  value,
  change,
  send,
  label = 'Enviar mensagem',
}: {
  value: string;
  change: (value: string) => void;
  send: (body: string) => Promise<void>;
  label?: string;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [busy, lock] = useState(false),
    [error, fail] = useState(''),
    [emoji, toggle] = useState(false);
  useLayoutEffect(() => {
    const el = field.current!;
    el.style.height = 'auto';
    el.style.height = Math.min(132, el.scrollHeight) + 'px';
  }, [value]);
  function insert(symbol: string) {
    const el = field.current!;
    const start = el.selectionStart;
    const next = value.slice(0, start) + symbol + value.slice(el.selectionEnd);
    if (next.length <= 4000) {
      change(next);
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(start + symbol.length, start + symbol.length);
      });
    }
    toggle(false);
  }
  return (
    <form
      className="wa-compose"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || !value.trim()) return;
        lock(true);
        fail('');
        toggle(false);
        try {
          await send(value.trim());
          change('');
        } catch (err) {
          fail((err as Error).message);
        } finally {
          lock(false);
          field.current?.focus();
        }
      }}
    >
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {emoji && (
        <div className="wa-emoji">
          {['👍', '😊', '🙏', '❤️', '👋', '✅', '🙂', '🎉'].map((symbol) => (
            <Button type="button" key={symbol} onClick={() => insert(symbol)}>
              {symbol}
            </Button>
          ))}
        </div>
      )}
      <div className="wa-row">
        <Button
          type="button"
          title="Emojis"
          aria-expanded={emoji}
          disabled={busy}
          onClick={() => toggle(!emoji)}
        >
          <Smile />
        </Button>
        <textarea
          ref={field}
          rows={1}
          aria-label="Mensagem"
          placeholder="Escreva uma mensagem"
          maxLength={4000}
          readOnly={busy}
          value={value}
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!e.repeat) e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <Button className="wa-send" title={label} aria-label={label} disabled={busy || !value.trim()}>
          <Send />
        </Button>
      </div>
    </form>
  );
}

type Row = {
  id: string;
  name: string;
  number: string;
  phone: string;
  instance?: string;
  origin?: string;
  server_id?: string;
  provider: string;
  state: string;
  agent: string;
  profile: string;
  version: number;
  enabled: number;
  send_blocked: number;
  checked: number;
  connected: number;
  received: number;
  last_event: number;
  last_delivery: string;
  error: string;
};
type List = {
  rows: Row[];
  profiles: { id: string; name: string; active: number }[];
  platformAdmin: boolean;
  servers: { id: string; name: string; origin: string }[];
  createServers: string[];
};
const labels: Record<string, string> = {
  meta: 'Meta Cloud API',
  evolution: 'Evolution API',
  fake: 'Simulador local',
  open: 'Ligada',
  free: 'Livre',
  bomclique: 'BomClique',
  occupied: 'Ocupado',
  unknownHook: 'Desconhecido',
  unchecked: 'Por verificar',
  connecting: 'A conectar',
  close: 'Desligada',
  qr: 'Aguardando QR',
  error: 'Erro',
  accepted: 'Aceite pelo fornecedor',
  unknown: 'Incerta · verificar antes de enviar',
  retry: 'Nova tentativa agendada',
  delivered: 'Entregue',
  sent: 'Enviada',
  read: 'Lida',
  failed: 'Falhou',
  auth: 'Acesso recusado. Verifique a chave.',
  provider: 'Fornecedor indisponível',
  190: 'Token inválido ou expirado',
  131031: 'Conta WhatsApp Business restrita',
  131030: 'Destinatário fora da lista de teste',
};
const date = (n: number) => (n ? new Date(n * 1000).toLocaleString('pt-PT') : 'Sem registo');
export function Channel({ local, base }: { local: boolean; base: string }) {
  const [list, set] = useState<List>(),
    [selected, choose] = useState(''),
    [provider, pick] = useState('meta');
  const [hook, setHook] = useState('unknown');
  const [manage, setManage] = useState(false);
  const editVersion = useRef<number | undefined>(undefined);
  const [busy, lock] = useState(false),
    [error, fail] = useState(''),
    [info, tell] = useState(''),
    [qr, show] = useState('');
  const row = list?.rows.find((r) => r.id === selected);
  const load = async () => set(await api<List>(base + 'channels'));
  useEffect(() => {
    load().catch((e) => fail(e.message));
  }, [base]);
  useEffect(() => {
    if (!selected || selected === 'new' || busy) return;
    const timer = setInterval(() => load().catch((e) => fail(e.message)), 15000);
    return () => clearInterval(timer);
  }, [base, selected, busy]);
  useEffect(() => {
    if (row?.state === 'open') show('');
  }, [row?.state]);
  useEffect(() => {
    if (qr) {
      const t = setTimeout(() => show(''), 45000);
      return () => clearTimeout(t);
    }
  }, [qr]);
  function open(r?: Row) {
    setHook('unknown');
    editVersion.current = r?.version;
    choose(r?.id ?? 'new');
    pick(r?.provider ?? (local ? 'fake' : 'meta'));
    fail('');
    tell('');
    show('');
  }
  function close() {
    choose('');
    fail('');
    show('');
  }
  async function send(action: string, data: object = {}) {
    if (busy) return;
    lock(true);
    fail('');
    tell('');
    show('');
    try {
      if (action === 'inspect' || action === 'subscribe') setHook('unknown');
      const res = await api<{ qr?: string; state?: string; webhook?: string }>(base + 'channels', {
        action,
        id: row?.id,
        version: editVersion.current,
        ...data,
      });
      if (res.webhook) {
        setHook(res.webhook);
        if (action === 'subscribe' && res.webhook === 'bomclique') tell('Webhook configurado.');
        return;
      }
      if (res.qr) show(res.qr);
      if (['add', 'edit', 'disable', 'enable', 'unblock'].includes(action)) close();
      tell(res.state ? 'Acesso verificado · ' + labels[res.state] : 'Operação concluída.');
    } catch (e) {
      fail((e as Error).message);
    } finally {
      await load().catch((e) => fail(e.message));
      lock(false);
    }
  }
  const feedback = (
    <>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {info && <p role="status">{info}</p>}
    </>
  );
  return (
    <div className="stack">
      <div className="line">
        <h2>Canais WhatsApp</h2>
        <Button className="primary" onClick={() => open()}>
          Adicionar canal
        </Button>
      </div>
      {!selected && feedback}
      {list?.rows.length === 0 && (
        <section className="card">Adicione um canal para receber conversas no Omnichat.</section>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {list?.rows.map((r) => (
          <section key={r.id} className="card stack min-w-0">
            <div className="line">
              <span className="wa-icon">
                <MessageCircle />
              </span>
              <h3 className="truncate">{r.name}</h3>
              <Badge active={!!r.enabled && !r.send_blocked && r.state === 'open'}>
                {!r.enabled
                  ? 'Desactivado'
                  : r.send_blocked
                    ? 'Só recepção'
                    : r.provider === 'meta' && r.state === 'open'
                      ? 'API acessível'
                      : labels[r.state]}
              </Badge>
            </div>
            <p className="break-all">
              {labels[r.provider]} · {r.number || r.instance || r.phone}
            </p>
            {r.instance && (
              <p className="break-all">
                {r.origin} · {r.instance}
              </p>
            )}
            <strong>Agente · {r.agent}</strong>
            <div>
              <p>Verificação · {date(r.checked)}</p>
              <p>Última ligação · {date(r.connected)}</p>
              <p>Último evento · {date(r.last_event)}</p>
              <p>Recepção · {date(r.received)}</p>
              <p>Entrega · {labels[r.last_delivery] || 'Sem confirmação'}</p>
            </div>
            {r.error && <p className="error">{labels[r.error] || 'Verifique as credenciais'}</p>}
            <Button className="outlineBtn" onClick={() => open(r)}>
              Gerir canal
            </Button>
          </section>
        ))}
      </div>
      {manage && list?.platformAdmin && (
        <Offcanvas title="Gestão de servidores" close={() => setManage(false)}>
          <div className="overflow-auto p-4">
            <Servers base={base} onChange={load} />
          </div>
        </Offcanvas>
      )}
      {selected && list && (
        <Offcanvas title={row?.name ?? 'Adicionar canal'} close={close} locked={busy}>
          <form
            onSubmit={(ev) => {
              ev.preventDefault();
              const data = Object.fromEntries(new FormData(ev.currentTarget));
              send(row ? 'edit' : 'add', {
                ...data,
                provider,
                external: row?.instance || row?.phone || data.external || 'local',
                consent: data.consent === 'on',
              });
            }}
          >
            <fieldset disabled={busy}>
              {feedback}
              {!row ? (
                <label>
                  Fornecedor
                  <Select value={provider} onChange={(e) => pick(e.target.value)}>
                    <option value="meta">Meta Cloud API</option>
                    <option value="evolution">Evolution API</option>
                    {local && <option value="fake">Simulador local</option>}
                  </Select>
                </label>
              ) : (
                <strong>{labels[provider]}</strong>
              )}
              <label>
                Nome do canal
                <Input name="name" required maxLength={80} defaultValue={row?.name} />
              </label>
              {provider !== 'fake' && (
                <>
                  {provider === 'evolution' &&
                    (row ? (
                      <p className="break-all">Servidor · {row.origin || 'Acesso revogado'}</p>
                    ) : (
                      <>
                        <label>
                          Servidor autorizado
                          <Select name="server" required defaultValue="">
                            <option disabled value="">
                              Seleccione um servidor aprovado
                            </option>
                            {list.servers.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name} · {s.origin}
                              </option>
                            ))}
                          </Select>
                        </label>
                        {list.platformAdmin ? (
                          <Button type="button" onClick={() => setManage(true)}>
                            Cadastrar ou gerir servidores
                          </Button>
                        ) : (
                          !list.servers.length && <p>Peça à plataforma para autorizar um servidor.</p>
                        )}
                      </>
                    ))}
                  <label>
                    {provider === 'meta' ? 'ID do número' : 'Instância'}
                    <Input
                      required
                      name="external"
                      readOnly={!!row}
                      defaultValue={row?.instance || row?.phone}
                    />
                  </label>
                  <label>
                    Número de apresentação
                    <Input name="number" type="tel" defaultValue={row?.number} />
                  </label>
                  {row?.id !== 'main' && (
                    <label>
                      {provider === 'meta' ? 'Token Meta' : 'Chave da instância'}
                      <Input
                        key={provider}
                        type="password"
                        autoComplete="new-password"
                        name="key"
                        placeholder={row ? 'Deixar em branco para manter' : 'Credencial de acesso'}
                      />
                    </label>
                  )}
                </>
              )}
              <label>
                Agente IA
                <Select name="profile" defaultValue={row?.profile ?? 'main'}>
                  {list.profiles
                    .filter((p) => p.active || p.id === 'main' || p.id === row?.profile)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                        {!p.active ? ' (inactivo)' : ''}
                      </option>
                    ))}
                </Select>
              </label>
              <label>
                <input required name="consent" type="checkbox" /> Confirmo que só responderei a contactos com
                consentimento.
              </label>
              {row && (
                <>
                  <h3>Diagnóstico</h3>
                  {!!row.send_blocked && (
                    <>
                      <p role="alert">
                        {labels[row.error] || 'Envios bloqueados.'}{' '}
                        {row.enabled ? 'A recepção continua activa.' : ''}
                      </p>
                      {!!row.enabled && (
                        <Button
                          type="button"
                          onClick={() =>
                            confirm(
                              'Confirmou a resolução do problema? As mensagens antigas não serão reenviadas.',
                            ) && send('unblock', { confirm: true })
                          }
                        >
                          Reactivar envios
                        </Button>
                      )}
                    </>
                  )}
                  <p>
                    O teste de acesso não envia mensagens. Peça uma mensagem ao contacto e consulte o estado
                    da resposta.
                  </p>
                  <p>
                    Estado · {labels[row.state]}
                    <br />
                    Recepção · {date(row.received)}
                    <br />
                    Entrega · {labels[row.last_delivery] || 'Sem confirmação'}
                  </p>
                  <Button type="button" onClick={() => send('check')}>
                    Testar acesso
                  </Button>
                  {provider === 'evolution' && !!row.enabled && (
                    <>
                      {list.createServers.includes(row.id) && (
                        <Button
                          type="button"
                          onClick={() =>
                            confirm('Criar uma nova instância com a chave guardada?') && send('create')
                          }
                        >
                          Criar instância
                        </Button>
                      )}
                      <p role="status">Webhook · {hook === 'unknown' ? labels.unknownHook : labels[hook]}</p>
                      <Button type="button" onClick={() => send('inspect')}>
                        Verificar webhook
                      </Button>
                      <Button
                        type="button"
                        disabled={hook !== 'free' && hook !== 'bomclique'}
                        onClick={() =>
                          confirm('Configurar o webhook deste canal após nova verificação?') &&
                          send('subscribe')
                        }
                      >
                        Configurar webhook
                      </Button>
                      <Button type="button" onClick={() => send('connect')}>
                        Obter QR Code
                      </Button>
                      {qr && <img src={qr} alt="QR temporário para ligar o WhatsApp" />}
                    </>
                  )}
                  {local && (row.provider === 'fake' || row.id === 'main') && (
                    <Button
                      type="button"
                      onClick={() => {
                        const body = prompt('Mensagem recebida no Omnichat');
                        if (body) send('simulate', { body });
                      }}
                    >
                      Simular recepção
                    </Button>
                  )}
                  <Button
                    type="button"
                    onClick={() =>
                      confirm(
                        row.enabled
                          ? 'Desactivar sem apagar histórico?'
                          : 'Reactivar sem reenviar mensagens anteriores?',
                      ) && send(row.enabled ? 'disable' : 'enable', { confirm: true })
                    }
                  >
                    {row.enabled ? 'Desactivar canal' : 'Reactivar canal'}
                  </Button>
                </>
              )}
            </fieldset>
            <footer>
              <Button type="button" disabled={busy} onClick={close}>
                Fechar
              </Button>
              <Button className="primary" disabled={busy}>
                Guardar
              </Button>
            </footer>
          </form>
        </Offcanvas>
      )}
    </div>
  );
}
