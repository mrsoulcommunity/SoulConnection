import React, { cloneElement, useId, useRef, useState } from 'react';
import SelectMenu from './SelectMenu.jsx';

const PROTOCOLS = [
  { value: 'vless', label: 'VLESS' },
  { value: 'vmess', label: 'VMess' },
  { value: 'trojan', label: 'Trojan' },
  { value: 'shadowsocks', label: 'Shadowsocks' },
];

const NETWORKS = [
  { value: 'tcp', label: 'TCP' },
  { value: 'ws', label: 'WebSocket' },
  { value: 'grpc', label: 'gRPC' },
  { value: 'h2', label: 'HTTP/2' },
  { value: 'kcp', label: 'mKCP' },
];

const SECURITIES = [
  { value: 'none', label: 'بدون امنیت' },
  { value: 'tls', label: 'TLS' },
  { value: 'reality', label: 'Reality' },
];

// Reality rides only RAW (tcp), gRPC and XHTTP -- and h2, which the config
// builder emits as XHTTP stream-one. On WebSocket and mKCP xray refuses the
// whole config, so the option is withheld rather than offered and then
// rejected on save. Mirrors REALITY_NETWORKS in electron/lib/parsers.cjs.
const REALITY_NETWORKS = new Set(['tcp', 'grpc', 'h2']);

const SS_METHODS = [
  'aes-128-gcm', 'aes-192-gcm', 'aes-256-gcm',
  'chacha20-ietf-poly1305', 'chacha20-poly1305', 'xchacha20-ietf-poly1305',
  '2022-blake3-aes-128-gcm', '2022-blake3-aes-256-gcm', '2022-blake3-chacha20-poly1305',
  'none', 'plain',
];

const TCP_HEADERS = [
  { value: 'none', label: 'بدون هدر' },
  { value: 'http', label: 'HTTP Obfuscation' },
];

const KCP_HEADERS = [
  { value: 'none', label: 'بدون هدر' },
  { value: 'srtp', label: 'srtp' },
  { value: 'utp', label: 'utp' },
  { value: 'wechat-video', label: 'wechat-video' },
  { value: 'dtls', label: 'dtls' },
  { value: 'wireguard', label: 'wireguard' },
];

const VLESS_FLOWS = [
  { value: '', label: 'بدون Flow' },
  { value: 'xtls-rprx-vision', label: 'xtls-rprx-vision' },
];

const VLESS_ENCRYPTIONS = [
  { value: 'none', label: 'بدون رمزنگاری (none)' },
];

const DEFAULT_FIELDS = {
  protocol: 'vless',
  name: '',
  address: '',
  port: 443,
  uuid: '',
  password: '',
  method: 'chacha20-ietf-poly1305',
  alterId: 0,
  scy: 'auto',
  network: 'tcp',
  security: 'tls',
  sni: '',
  alpn: '',
  fingerprint: '',
  allowInsecure: false,
  host: '',
  path: '',
  headerType: 'none',
  serviceName: '',
  flow: '',
  encryption: 'none',
  publicKey: '',
  shortId: '',
  spiderX: '',
};

// The label used to be a bare <label> sitting next to the control rather than
// pointing at it, in all twenty-odd fields of this form: visually a label,
// programmatically a floating scrap of text. Clicking it did nothing and a
// screen reader read the inputs out as unnamed. Rather than thread an id
// through every call site by hand -- which is exactly the kind of bookkeeping
// that goes stale one field at a time -- Field mints the id itself and hands
// it to whichever control it was given.
function Field({ label, children, hint, span }) {
  const id = useId();
  const hintId = `${id}-hint`;
  // Only a real form control can be pointed at. One field wraps its own
  // <label> around a checkbox and already names itself; giving that an
  // htmlFor would aim a label at a label.
  const isSelectMenu = React.isValidElement(children) && children.type === SelectMenu;
  const labelable = React.isValidElement(children)
    && (['input', 'select', 'textarea'].includes(children.type) || isSelectMenu);
  const control = labelable
    ? cloneElement(children, {
      id: children.props.id || id,
      ...(isSelectMenu
        ? { ariaDescribedBy: hint ? hintId : children.props.ariaDescribedBy, ariaLabel: label }
        : { 'aria-describedby': hint ? hintId : children.props['aria-describedby'] }),
    })
    : children;

  return (
    <div className={`custom-field ${span ? 'span-2' : ''}`}>
      {labelable
        ? <label className="field-label" htmlFor={id}>{label}</label>
        : <span className="field-label">{label}</span>}
      {control}
      {hint && <span className="setting-hint custom-field-hint" id={hintId}>{hint}</span>}
    </div>
  );
}

function Group({ title, children }) {
  return (
    <div className="custom-form-group">
      <h4 className="custom-form-group-title">{title}</h4>
      <div className="custom-form-grid">{children}</div>
    </div>
  );
}

export default function CustomConfigForm({ onSubmit, onCancel }) {
  const [fields, setFields] = useState(DEFAULT_FIELDS);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // This form is long enough to scroll, and the error lands at the very
  // bottom. Announcing it is not enough on its own -- submit leaves focus on
  // a button that now sits next to a message the user may never scroll to --
  // so the message itself takes focus and is read out where it is.
  const errorRef = useRef(null);

  const set = (patch) => setFields((f) => ({ ...f, ...patch }));

  const { protocol, network, security } = fields;
  const isVmessOrVless = protocol === 'vmess' || protocol === 'vless';
  const isTrojanOrSs = protocol === 'trojan' || protocol === 'shadowsocks';
  const showTls = security === 'tls';
  const showReality = security === 'reality';
  const showPathHost = network === 'ws' || network === 'h2' || (network === 'tcp' && fields.headerType === 'http');
  const showServiceName = network === 'grpc';
  const showHeaderType = network === 'tcp' || network === 'kcp';
  const realityAllowed = protocol !== 'vmess' && REALITY_NETWORKS.has(network);
  const securityOptions = realityAllowed ? SECURITIES : SECURITIES.filter((s) => s.value !== 'reality');
  const portNum = Number(fields.port);
  const hasRequired = Boolean(
    fields.address.trim()
    && Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535
    && (!isVmessOrVless || fields.uuid.trim())
    && (!isTrojanOrSs || fields.password.trim())
  );

  function validateClientSide() {
    if (!fields.address.trim()) return 'آدرس سرور را وارد کن';
    const port = Number(fields.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return 'پورت باید بین 1 تا 65535 باشد';
    if (isVmessOrVless) {
      const uuidRe = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
      if (!uuidRe.test(fields.uuid.trim())) return 'UUID نامعتبر است (فرمت: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx)';
    }
    if (isTrojanOrSs && !fields.password.trim()) return 'رمز عبور را وارد کن';
    return '';
  }

  function failWith(message) {
    setError(message);
    // After the paint that renders it.
    requestAnimationFrame(() => errorRef.current?.focus());
  }

  async function handleSubmit() {
    const clientError = validateClientSide();
    if (clientError) { failWith(clientError); return; }
    setError('');
    setLoading(true);
    try {
      await onSubmit({ ...fields, port: Number(fields.port) });
    } catch (err) {
      failWith(err.message || 'خطا رخ داد');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="custom-config-wrap">
      <div className="custom-config-form">
        <Group title="نوع کانفیگ">
        <Field label="پروتکل">
          <SelectMenu
            className="setting-select"
            value={protocol}
            options={PROTOCOLS}
            onChange={(val) => set({ protocol: val, security: val === 'vmess' && security === 'reality' ? 'tls' : security })}
          />
        </Field>
        <Field label="نام (اختیاری)">
          <input value={fields.name} placeholder="نام دلخواه برای این سرور" onChange={(e) => set({ name: e.target.value })} />
        </Field>
      </Group>

      <Group title="آدرس سرور">
        <Field label="آدرس سرور (Host / IP)">
          <input className="mono" value={fields.address} placeholder="example.com" onChange={(e) => set({ address: e.target.value })} />
        </Field>
        <Field label="پورت">
          <input className="mono" type="number" min={1} max={65535} value={fields.port} onChange={(e) => set({ port: e.target.value })} />
        </Field>
      </Group>

      <Group title="احراز هویت">
        {isVmessOrVless && (
          <Field label="شناسه کاربری (UUID)" span>
            <input className="mono" value={fields.uuid} placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" onChange={(e) => set({ uuid: e.target.value })} />
          </Field>
        )}
        {protocol === 'vmess' && (
          <>
            <Field label="Alter ID">
              <input className="mono" type="number" min={0} value={fields.alterId} onChange={(e) => set({ alterId: e.target.value })} />
            </Field>
            <Field label="روش رمزنگاری">
              <SelectMenu
                className="setting-select"
                value={fields.scy}
                options={['auto', 'aes-128-gcm', 'chacha20-poly1305', 'none']}
                onChange={(val) => set({ scy: val })}
              />
            </Field>
          </>
        )}
        {protocol === 'vless' && (
          <>
            <Field label="جریان (Flow)">
              <SelectMenu
                className="setting-select"
                value={fields.flow}
                options={VLESS_FLOWS}
                onChange={(val) => set({ flow: val })}
              />
            </Field>
            <Field label="رمزنگاری (Encryption)">
              <SelectMenu
                className="setting-select"
                value={fields.encryption || 'none'}
                options={VLESS_ENCRYPTIONS}
                onChange={(val) => set({ encryption: val })}
              />
            </Field>
          </>
        )}
        {protocol === 'trojan' && (
          <Field label="رمز عبور" span>
            <input className="mono" type="text" value={fields.password} onChange={(e) => set({ password: e.target.value })} />
          </Field>
        )}
        {protocol === 'shadowsocks' && (
          <>
            <Field label="روش رمزنگاری (Method)">
              <SelectMenu
                className="setting-select"
                value={fields.method}
                options={SS_METHODS}
                onChange={(val) => set({ method: val })}
              />
            </Field>
            <Field label="رمز عبور">
              <input className="mono" type="text" value={fields.password} onChange={(e) => set({ password: e.target.value })} />
            </Field>
          </>
        )}
      </Group>

      {protocol !== 'shadowsocks' && (
        <Group title="انتقال و شبکه">
          <Field label="نوع شبکه">
            <SelectMenu
              className="setting-select"
              value={network}
              options={NETWORKS}
              onChange={(next) => {
                // Switching to a transport Reality cannot ride has to move the
                // security field with it, or the select would show "TLS" while
                // the state still said "reality" and the save would fail.
                const keepsReality = protocol !== 'vmess' && REALITY_NETWORKS.has(next);
                set({
                  network: next,
                  headerType: 'none',
                  security: security === 'reality' && !keepsReality ? 'tls' : security,
                });
              }}
            />
          </Field>
          {showHeaderType && (
            <Field label="نوع هدر (Header Type)">
              <SelectMenu
                className="setting-select"
                value={fields.headerType}
                options={network === 'tcp' ? TCP_HEADERS : KCP_HEADERS}
                onChange={(val) => set({ headerType: val })}
              />
            </Field>
          )}
          {showServiceName && (
            <Field label="نام سرویس (Service Name)" span>
              <input className="mono" value={fields.serviceName} onChange={(e) => set({ serviceName: e.target.value })} />
            </Field>
          )}
          {showPathHost && (
            <>
              <Field label="مسیر (Path)">
                <input className="mono" value={fields.path} placeholder="/" onChange={(e) => set({ path: e.target.value })} />
              </Field>
              <Field label="هدر میزبان (Host)">
                <input className="mono" value={fields.host} placeholder="—" onChange={(e) => set({ host: e.target.value })} />
              </Field>
            </>
          )}
        </Group>
      )}

      {protocol !== 'shadowsocks' && (
        <Group title="امنیت">
          <Field label="پروتکل امنیتی">
            <SelectMenu
              className="setting-select"
              value={security}
              options={securityOptions}
              onChange={(val) => set({ security: val })}
            />
          </Field>
          {(showTls || showReality) && (
            <Field label="SNI">
              <input className="mono" value={fields.sni} placeholder={fields.address} onChange={(e) => set({ sni: e.target.value })} />
            </Field>
          )}
          {showTls && (
            <>
              <Field label="ALPN">
                <input className="mono" value={fields.alpn} placeholder="h2,http/1.1" onChange={(e) => set({ alpn: e.target.value })} />
              </Field>
              <Field label="اثر انگشت (Fingerprint)">
                <input className="mono" value={fields.fingerprint} placeholder="chrome" onChange={(e) => set({ fingerprint: e.target.value })} />
              </Field>
              <Field label="گواهی نامعتبر">
                <label className="custom-checkbox-row">
                  <input type="checkbox" checked={fields.allowInsecure} onChange={(e) => set({ allowInsecure: e.target.checked })} />
                  <span>گواهی نامعتبر را هم بپذیر</span>
                </label>
              </Field>
            </>
          )}
          {showReality && (
            <>
              <Field label="اثر انگشت (Fingerprint)">
                <input className="mono" value={fields.fingerprint} placeholder="chrome" onChange={(e) => set({ fingerprint: e.target.value })} />
              </Field>
              <Field label="کلید عمومی (Public Key)">
                <input className="mono" value={fields.publicKey} onChange={(e) => set({ publicKey: e.target.value })} />
              </Field>
              <Field label="شناسه کوتاه (Short ID)">
                <input className="mono" value={fields.shortId} onChange={(e) => set({ shortId: e.target.value })} />
              </Field>
              <Field label="Spider X">
                <input className="mono" value={fields.spiderX} placeholder="/" onChange={(e) => set({ spiderX: e.target.value })} />
              </Field>
            </>
          )}
        </Group>
      )}

      {error && <div className="error-msg" role="alert" tabIndex={-1} ref={errorRef}>{error}</div>}
      </div>

      <div className="row custom-config-foot">
        <button className="btn" onClick={onCancel}>انصراف</button>
        <button className="btn primary" onClick={handleSubmit} disabled={loading || !hasRequired}>
          {loading ? 'در حال افزودن…' : 'افزودن کانفیگ'}
        </button>
      </div>
    </div>
  );
}
