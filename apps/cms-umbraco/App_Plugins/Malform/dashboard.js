import { UmbLitElement } from '@umbraco-cms/backoffice/lit-element';
import { html, css, nothing } from '@umbraco-cms/backoffice/external/lit';
import { UMB_AUTH_CONTEXT } from '@umbraco-cms/backoffice/auth';

const tall = new Intl.NumberFormat('nb-NO');
const prosent = (n) => (n * 100).toLocaleString('nb-NO', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

const ETIKETT = { nn: 'Nynorsk', nb: 'Bokmål', ukjent: 'Ukjent' };

// The switch and the text disagree. An unknown text has no verdict to disagree with.
const avvik = (s) => s.erNynorsk != null && s.malform !== 'ukjent' && s.erNynorsk !== (s.malform === 'nn');

// The report sends content.Key, which is the same GUID the edit view uses.
// A plain link rather than click handling, so middle-click and "open in new tab" work.
const redigerLenke = (id) => `/umbraco/section/content/workspace/document/edit/${id}/invariant/`;

export default class KiNorgeMalformDashboard extends UmbLitElement {
  static properties = {
    _rapport: { state: true },
    _feil: { state: true },
    _laster: { state: true },
    _sortKol: { state: true },
    _sortStigende: { state: true },
    _forklaring: { state: true },
  };

  #auth;

  constructor() {
    super();
    this._rapport = null;
    this._feil = null;
    this._laster = true;
    this._sortKol = 'tegn';
    this._sortStigende = false;
    this._forklaring = null;

    this.consumeContext(UMB_AUTH_CONTEXT, (auth) => {
      if (!auth) return;
      this.#auth = auth;
      this.#hent();
    });
  }

  async #hent() {
    this._laster = true;
    this._feil = null;
    try {
      const token = await this.#auth.getLatestToken();
      const svar = await fetch('/umbraco/management/api/v1/malform', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!svar.ok) throw new Error(`HTTP ${svar.status}`);
      this._rapport = await svar.json();
    } catch (feil) {
      this._feil = feil.message ?? String(feil);
    } finally {
      this._laster = false;
    }
  }

  render() {
    if (this._laster) return html`<uui-box><uui-loader></uui-loader></uui-box>`;
    if (this._feil) {
      return html`<uui-box headline="Kunne ikke hente rapporten">
        <p>${this._feil}</p>
        <uui-button look="secondary" @click=${() => this.#hent()}>Prøv igjen</uui-button>
      </uui-box>`;
    }
    if (!this._rapport) return nothing;

    return html`
      ${this.#tall()}
      ${this.#tabell()}
    `;
  }

  #tall() {
    const r = this._rapport;
    if (!r.tegnTotalt) {
      return html`<uui-box headline="Andel nynorsk">
        <p class="hjelp">
          Ingen publiserte sider med nok tekst til å måles. Kravet kan verken bekreftes
          eller avkreftes.
        </p>
        <uui-button look="secondary" compact @click=${() => this.#hent()}>Oppdater</uui-button>
      </uui-box>`;
    }
    const bredde = Math.min(100, r.andelTegn * 100);
    return html`
      <uui-box headline="Andel nynorsk">
        <div class="topp">
          <span class="stortall ${r.kravetErNadd ? 'ok' : 'under'}">${prosent(r.andelTegn)} %</span>
          <uui-tag color=${r.kravetErNadd ? 'positive' : 'warning'}>
            ${r.kravetErNadd ? 'Over kravet' : 'Under kravet'}
          </uui-tag>
          <uui-button look="secondary" compact @click=${() => this.#hent()}>Oppdater</uui-button>
        </div>

        <div class="spor">
          <div class="fyll ${r.kravetErNadd ? 'ok' : ''}" style="width:${bredde}%"></div>
          <div class="grense" style="left:${r.kravet * 100}%"></div>
        </div>
        <div class="grenselapp">kravet ${prosent(r.kravet)} %</div>

        <dl>
          <div><dt>Nynorsk</dt><dd>${tall.format(r.tegnNynorsk)} av ${tall.format(r.tegnTotalt)} tegn</dd></div>
          <div><dt>Sider</dt><dd>${r.siderNynorsk} nynorsk, ${r.siderBokmal} bokmål (${prosent(r.andelSider)} %)</dd></div>
          ${this.#ukjentLinje(r)}
          ${this.#avvikLinje(r)}
          ${r.kravetErNadd
            ? nothing
            : html`<div><dt>Mangler</dt><dd>${tall.format(r.tegnSomMangler)} tegn må over fra bokmål til nynorsk</dd></div>`}
        </dl>
      </uui-box>
    `;
  }

  #ukjentLinje(r) {
    const ukjente = r.sider.filter((s) => s.malform === 'ukjent');
    if (!ukjente.length) return nothing;
    const utenOrd = ukjente.filter((s) => s.nynorskTreff + s.bokmalTreff === 0).length;
    const tynt = ukjente.length - utenOrd;
    const deler = [];
    if (utenOrd) deler.push(`${utenOrd} uten norske ord`);
    if (tynt) deler.push(`${tynt} med for tynt grunnlag`);
    return html`<div>
      <dt>Ukjent</dt>
      <dd>${ukjente.length} side${ukjente.length === 1 ? '' : 'r'} holdt utenfor, ${deler.join(' og ')}</dd>
    </div>`;
  }

  #avvikLinje(r) {
    const antall = r.sider.filter(avvik).length;
    if (!antall) return nothing;
    return html`<div>
      <dt>Avvik</dt>
      <dd>${antall} side${antall === 1 ? '' : 'r'} der merket nynorsk ikke stemmer med teksten</dd>
    </div>`;
  }

  #sorter(kol) {
    if (this._sortKol === kol) {
      this._sortStigende = !this._sortStigende;
    } else {
      this._sortKol = kol;
      // Text reads naturally A to Å, numbers are most interesting from the top.
      this._sortStigende = kol === 'navn' || kol === 'innholdstype' || kol === 'malform' || kol === 'erNynorsk';
    }
  }

  #sorterteSider() {
    const kol = this._sortKol;
    const retning = this._sortStigende ? 1 : -1;

    return [...this._rapport.sider].sort((a, b) => {
      // The Målform column shows both which written standard dominates and how pure the page
      // is. Sorting follows what is shown: first group, then degree of mixing, then
      // unknowns always end up at the bottom.
      if (kol === 'malform') {
        const rang = (s) => (s.malform === 'ukjent' ? 2 : s.malform === 'nb' ? 0 : 1);
        const ra = rang(a);
        const rb = rang(b);
        // Unknowns are not a written standard and belong at the bottom whatever the direction. Bokmål and
        // nynorsk on the other hand swap places, otherwise the arrow does nothing visible.
        if (ra !== rb) return ra === 2 || rb === 2 ? ra - rb : (ra - rb) * retning;
        if (a.malform === 'ukjent') return (a.nynorskTreff + a.bokmalTreff) - (b.nynorskTreff + b.bokmalTreff);
        return (a.andel - b.andel) * retning;
      }

      // Disagreements first, since they are what needs fixing. Types without the switch stay at the bottom.
      if (kol === 'erNynorsk') {
        const rang = (s) => (s.erNynorsk == null ? 3 : avvik(s) ? 0 : s.erNynorsk ? 1 : 2);
        const ra = rang(a);
        const rb = rang(b);
        if (ra !== rb) return ra === 3 || rb === 3 ? ra - rb : (ra - rb) * retning;
        return b.tegn - a.tegn;
      }

      const x = a[kol];
      const y = b[kol];
      const primaer = typeof x === 'number' && typeof y === 'number'
        ? (x - y) * retning
        : String(x).localeCompare(String(y), 'nb') * retning;
      // On equal values the largest page is the most interesting. That makes a click on
      // Målform gather the bokmål pages with the largest at the top, which is what you are
      // after when looking for what to translate.
      return primaer !== 0 ? primaer : b.tegn - a.tegn;
    });
  }

  #hode(kol, tekst, hjelp, hjelpLabel) {
    const aktiv = this._sortKol === kol;
    const pil = aktiv ? (this._sortStigende ? '\u2191' : '\u2193') : '';
    return html`
      <uui-table-head-cell>
        <button class="sorter ${aktiv ? 'aktiv' : ''}" @click=${() => this.#sorter(kol)}
          aria-label=${`Sorter på ${tekst}`}>
          ${tekst}<span class="pil">${pil}</span>
        </button>
        ${hjelp
          ? html`<button class="hjelpeknapp" aria-expanded=${this._forklaring === hjelp}
              aria-label=${hjelpLabel} @click=${() => { this._forklaring = this._forklaring === hjelp ? null : hjelp; }}>?</button>`
          : nothing}
      </uui-table-head-cell>`;
  }

  /// A pure written standard needs no percentage. It is only shown when the page actually mixes,
  /// so that the number is an exception that means something and not noise on every row.
  #blanding(s) {
    if (s.malform === 'ukjent') {
      return html`<span class="svak">${s.nynorskTreff + s.bokmalTreff} markørord</span>`;
    }
    if (s.andel >= 1) return nothing;
    return html`<span class="svak">${prosent(s.andel)} %</span>`;
  }

  #bryter(s) {
    if (s.erNynorsk == null) return html`<span class="svak">Finnes ikke</span>`;
    return html`<uui-tag look="secondary" color=${s.erNynorsk ? 'positive' : 'default'}>
        ${s.erNynorsk ? 'Ja' : 'Nei'}
      </uui-tag>
      ${avvik(s)
        ? html`<uui-icon class="avvik" name="icon-alert" title="Stemmer ikke med teksten"
            aria-label="Stemmer ikke med teksten" role="img"></uui-icon>`
        : nothing}`;
  }

  #tabell() {
    if (!this._rapport.sider.length) return nothing;
    return html`
      <uui-box headline="Alle sider">
        ${this._forklaring === 'malform'
          ? html`<p class="forklaring">
              De fleste sider er skrevet i én målform, og da står bare målformen. Er siden en
              blanding, vises hvor stor del av den som er i den dominerende målformen. «75 %
              Nynorsk» betyr at en fjerdedel av teksten er bokmål, og at siden bør leses gjennom.
              Sider uten nok norsk tekst til å avgjøres står som ukjent, med antall funne
              markørord.
            </p>`
          : nothing}
        ${this._forklaring === 'merket'
          ? html`<p class="forklaring">
              Viser om siden er merket som nynorsk i innstillingene, slik den er publisert. Merket
              teller ikke med i kravet, som måles på teksten. Varseltegnet betyr at merket og
              teksten ikke stemmer overens, og at en av dem bør rettes.
            </p>`
          : nothing}
        <uui-table>
          <uui-table-head>
            ${this.#hode('navn', 'Side')}
            ${this.#hode('innholdstype', 'Type')}
            ${this.#hode('malform', 'Målform', 'malform', 'Hva betyr målform')}
            ${this.#hode('erNynorsk', 'Merket nynorsk', 'merket', 'Hva betyr merket nynorsk')}
            ${this.#hode('tegn', 'Tegn')}
          </uui-table-head>
          ${this.#sorterteSider().map(
            (s) => html`
              <uui-table-row>
                <uui-table-cell>
                  <a class="sidelenke" href=${redigerLenke(s.id)}>
                    ${s.navn}
                    ${s.url ? html`<span class="url">${s.url}</span>` : nothing}
                  </a>
                </uui-table-cell>
                <uui-table-cell>${s.innholdstype}</uui-table-cell>
                <uui-table-cell>
                  <uui-tag look="secondary" color=${s.malform === 'nn' ? 'positive' : 'default'}>
                    ${ETIKETT[s.malform] ?? s.malform}
                  </uui-tag>
                  ${this.#blanding(s)}
                </uui-table-cell>
                <uui-table-cell>${this.#bryter(s)}</uui-table-cell>
                <uui-table-cell>${tall.format(s.tegn)}</uui-table-cell>
              </uui-table-row>
            `,
          )}
        </uui-table>
      </uui-box>
    `;
  }

  static styles = css`
    :host {
      display: block;
      padding: var(--uui-size-layout-1);
    }
    uui-box {
      margin-bottom: var(--uui-size-layout-1);
    }
    .topp {
      display: flex;
      align-items: center;
      gap: var(--uui-size-space-4);
      flex-wrap: wrap;
      margin-bottom: var(--uui-size-space-4);
    }
    .stortall {
      font-size: 2.5rem;
      font-weight: 700;
      line-height: 1;
      font-variant-numeric: tabular-nums;
    }
    .stortall.ok {
      color: var(--uui-color-positive);
    }
    .stortall.under {
      color: var(--uui-color-warning-standalone);
    }
    .spor {
      position: relative;
      height: 20px;
      background: var(--uui-color-surface-alt);
      border-radius: 4px;
      overflow: hidden;
    }
    .fyll {
      position: absolute;
      inset: 0 auto 0 0;
      background: var(--uui-color-warning-standalone);
      border-radius: 4px;
    }
    .fyll.ok {
      background: var(--uui-color-positive);
    }
    .grense {
      position: absolute;
      top: 0;
      bottom: 0;
      width: 2px;
      background: var(--uui-color-text);
    }
    .grenselapp {
      font-size: var(--uui-type-small-size);
      color: var(--uui-color-text-alt);
      margin: var(--uui-size-space-2) 0 var(--uui-size-space-5);
    }
    dl {
      margin: 0;
      display: grid;
      gap: var(--uui-size-space-2);
    }
    dl div {
      display: flex;
      gap: var(--uui-size-space-3);
    }
    dt {
      font-weight: 700;
      min-width: 7rem;
    }
    dd {
      margin: 0;
    }
    .hjelp {
      color: var(--uui-color-text-alt);
      margin-top: 0;
    }
    uui-table-head-cell {
      white-space: nowrap;
    }
    .sorter {
      background: none;
      border: 0;
      padding: 0;
      font: inherit;
      color: inherit;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .sorter:hover {
      text-decoration: underline;
    }
    .sorter.aktiv {
      font-weight: 700;
    }
    .sorter:focus-visible,
    .hjelpeknapp:focus-visible {
      outline: 2px solid var(--uui-color-focus);
      outline-offset: 2px;
    }
    .pil {
      font-size: 0.8em;
      width: 0.8em;
    }
    .hjelpeknapp {
      margin-left: 6px;
      width: 17px;
      height: 17px;
      border-radius: 50%;
      border: 1px solid var(--uui-color-border);
      background: var(--uui-color-surface);
      color: var(--uui-color-text-alt);
      font-size: 11px;
      line-height: 1;
      cursor: pointer;
      vertical-align: middle;
    }
    .hjelpeknapp:hover {
      border-color: var(--uui-color-focus);
      color: var(--uui-color-text);
    }
    .forklaring {
      background: var(--uui-color-surface-alt);
      border-radius: 4px;
      padding: var(--uui-size-space-4);
      margin: 0 0 var(--uui-size-space-4);
      color: var(--uui-color-text-alt);
      font-size: var(--uui-type-small-size);
    }
    .avvik {
      color: var(--uui-color-warning-standalone);
      vertical-align: middle;
      margin-left: var(--uui-size-space-2);
    }
    .svak {
      color: var(--uui-color-text-alt);
      white-space: nowrap;
    }
    .sidelenke {
      display: block;
      color: inherit;
      text-decoration: none;
    }
    .sidelenke:hover .url,
    .sidelenke:focus-visible .url {
      color: var(--uui-color-interactive-emphasis);
    }
    .sidelenke:hover {
      text-decoration: underline;
      color: var(--uui-color-interactive-emphasis);
    }
    .sidelenke:focus-visible {
      outline: 2px solid var(--uui-color-focus);
      outline-offset: 2px;
    }
    .url {
      display: block;
      font-size: var(--uui-type-small-size);
      color: var(--uui-color-text-alt);
    }
  `;
}

customElements.define('kinorge-malform-dashboard', KiNorgeMalformDashboard);
