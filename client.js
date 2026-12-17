/**
 * dsh-skills-engine · Client 半边
 *
 * 输入框「技能」按钮（conversation.input.left，order 130，位于图片按钮右侧）、
 * 技能下拉框、导入技能弹窗、我的技能弹窗，以及把技能插入输入框的 reference chip。
 *
 * 约束：浏览器侧零外部依赖（只 require 宿主提供的 react / react-dom），
 * 固定浮层 portal 到 document.body；所有样式类以 dsh-sk- 前缀，
 * chip CSS 只匹配 [data-composer-chip="dsh-skills-engine"]。
 */
window.__ModuleLoader__.load({
  id: 'dsh-skills-engine',
  factory (require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement
    const {
      useState, useEffect, useRef, useCallback, useLayoutEffect,
    } = React

    const API = (() => {
      try { return new URL('api/dsh-skills-engine', document.baseURI).pathname } catch { return '/api/dsh-skills-engine' }
    })()

    const CHIP_SOURCE = 'dsh-skills-engine'
    const MAX_FILES = 2000
    const MAX_FILE_BYTES = 100 * 1024 * 1024
    const MAX_TOTAL_BYTES = 100 * 1024 * 1024
    const MAX_ZIP_BYTES = 100 * 1024 * 1024
    const JUNK_SEGMENTS = new Set(['.git', 'node_modules', '__MACOSX', '__pycache__', '.svn', '.hg'])
    const JUNK_FILES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini'])

    let sessionsApi = null
    let chipReady = false

    // 与图标/遮罩共用的技能 glyph
    const ICON_SKILL_PATH = 'M8 1.2c.6 3.4 2.1 4.9 5.5 5.5-3.4.6-4.9 2.1-5.5 5.5-.6-3.4-2.1-4.9-5.5-5.5 3.4-.6 4.9-2.1 5.5-5.5Z'
    const ICON_SKILL_PATH_2 = 'M12.7 10.2c.25 1.45.85 2.05 2.3 2.3-1.45.25-2.05.85-2.3 2.3-.25-1.45-.85-2.05-2.3-2.3 1.45-.25 2.05-.85 2.3-2.3Z'
    const CHIP_MASK = 'url("data:image/svg+xml,' + encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="black" d="${ICON_SKILL_PATH}"/><path fill="black" opacity=".55" d="${ICON_SKILL_PATH_2}"/></svg>`,
    ) + '")'

    const AVATAR_COLORS = [
      { bg: '#EEF2FF', fg: '#4338CA' },
      { bg: '#E0F2FE', fg: '#0369A1' },
      { bg: '#DCFCE7', fg: '#15803D' },
      { bg: '#FEF3C7', fg: '#B45309' },
      { bg: '#FCE7F3', fg: '#BE185D' },
      { bg: '#F3E8FF', fg: '#6D28D9' },
      { bg: '#FFE4E6', fg: '#BE123C' },
      { bg: '#CCFBF1', fg: '#0F766E' },
    ]

    const CSS = `
.dsh-sk-toggle {
  position: relative;
  display: inline-flex; align-items: center; gap: 5px; cursor: pointer;
  padding: 5px 11px; border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-label-primary, #1f2329) 13%, transparent);
  background:
    linear-gradient(180deg, rgba(255,255,255,.46), rgba(255,255,255,.08) 46%, rgba(255,255,255,0) 62%),
    color-mix(in srgb, var(--dsw-alias-bg-layer-1, #fff) 56%, transparent);
  -webkit-backdrop-filter: blur(14px) saturate(1.7);
  backdrop-filter: blur(14px) saturate(1.7);
  box-shadow:
    inset 0 1px 0 rgba(255,255,255,.6),
    inset 0 -1px 0 rgba(255,255,255,.12),
    0 2px 8px -2px rgba(15,23,42,.18);
  color: var(--dsw-alias-label-secondary, #8a8f99);
  font-size: 12px; line-height: 1.4; white-space: nowrap; font-family: inherit;
  isolation: isolate;
  transition: color .18s, background .18s, border-color .18s, box-shadow .18s, transform .12s;
}
.dsh-sk-toggle > svg, .dsh-sk-toggle > span { position: relative; z-index: 3; }
.dsh-sk-toggle:hover {
  color: var(--dsw-alias-label-primary, #1f2329);
  box-shadow:
    inset 0 1px 0 rgba(255,255,255,.7),
    inset 0 -1px 0 rgba(255,255,255,.16),
    0 4px 12px -3px rgba(15,23,42,.22);
}
.dsh-sk-toggle[aria-expanded="true"] {
  color: var(--dsw-alias-label-primary, #1f2329);
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary, #247bbf) 38%, transparent);
}
.dsh-sk-toggle:active { transform: translateY(.5px) scale(.985); }
.dsh-sk-toggle:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, #247bbf);
  outline-offset: 2px;
}
.dsh-sk-toggle:disabled { opacity: .55; cursor: default; }

[data-composer-chip="dsh-skills-engine"] > span {
  border-radius: 7px;
  padding: 0 7px 0 6px;
  background: var(--dsw-alias-state-business-tertiary, color-mix(in srgb, var(--dsw-alias-brand-primary, #4f46e5) 12%, transparent));
  color: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary, #4f46e5));
  cursor: default;
}
[data-composer-chip="dsh-skills-engine"] > span > [aria-hidden] {
  width: 13px; height: 13px; align-self: center; font-size: 0;
  background: currentColor; color: var(--dsw-alias-brand-primary, #4f46e5);
  -webkit-mask: ${CHIP_MASK} center / contain no-repeat;
  mask: ${CHIP_MASK} center / contain no-repeat;
}

.dsh-sk-pop, .dsh-sk-modal, .dsh-sk-overlay, .dsh-sk-pop *, .dsh-sk-modal * { box-sizing: border-box; }
.dsh-sk-pop {
  position: fixed; z-index: 2147483000;
  display: flex; flex-direction: column;
  overflow: hidden;
  border-radius: 14px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(31,35,41,.10));
  background: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-1, #fff));
  color: var(--dsw-alias-label-primary, #1f2329);
  box-shadow: 0 18px 50px -14px rgba(15,23,42,.35), 0 2px 8px rgba(15,23,42,.10);
  font-family: inherit;
}
.dsh-sk-searchRow {
  flex: none; display: flex; align-items: center; gap: 8px;
  padding: 10px 12px 9px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(31,35,41,.08));
  color: var(--dsw-alias-label-secondary, #646a73);
}
.dsh-sk-searchInput {
  flex: 1; min-width: 0; border: 0; outline: 0; background: transparent;
  padding: 3px 0; margin: 0; font: inherit; font-size: 13px; line-height: 20px;
  color: var(--dsw-alias-label-primary, #1f2329);
}
.dsh-sk-searchInput::placeholder { color: var(--dsw-alias-label-secondary, #8a8f99); opacity: .8; }
.dsh-sk-popList { flex: 1; min-height: 0; overflow-y: auto; padding: 6px; }
.dsh-sk-row {
  display: flex; align-items: center; border-radius: 10px;
  transition: background .12s;
}
.dsh-sk-row:hover, .dsh-sk-row[data-active="true"] {
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #1f2329) 6%, transparent);
}
.dsh-sk-rowMain {
  flex: 1; min-width: 0; display: flex; align-items: center; gap: 9px;
  padding: 7px 8px; border: 0; border-radius: 10px; background: transparent;
  color: inherit; text-align: left; font: inherit; cursor: pointer;
  outline: 0;
}
.dsh-sk-rowMain:focus-visible { box-shadow: inset 0 0 0 2px var(--dsw-alias-brand-primary, #247bbf); }
.dsh-sk-rowText { flex: 1; min-width: 0; }
.dsh-sk-skillName {
  display: block; color: var(--dsw-alias-label-primary, #1f2329);
  font-size: 13px; font-weight: 500; line-height: 18px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.dsh-sk-skillDesc {
  display: block; margin-top: 1px; color: var(--dsw-alias-label-secondary, #646a73);
  font-size: 12px; line-height: 16px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.dsh-sk-avatar {
  flex: none; display: inline-flex; align-items: center; justify-content: center;
  font-weight: 600; line-height: 1; user-select: none;
}
.dsh-sk-pin {
  flex: none; width: 28px; height: 28px; margin-right: 4px;
  display: inline-flex; align-items: center; justify-content: center;
  border: 0; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary, #8a8f99);
  cursor: pointer; outline: 0;
}
.dsh-sk-pin:hover { color: var(--dsw-alias-label-primary, #1f2329); background: color-mix(in srgb, var(--dsw-alias-label-primary, #1f2329) 7%, transparent); }
.dsh-sk-pin[aria-pressed="true"] { color: var(--dsw-alias-brand-primary, #247bbf); }
.dsh-sk-pin:focus-visible { box-shadow: 0 0 0 2px var(--dsw-alias-brand-primary, #247bbf); }
.dsh-sk-pin:disabled { opacity: .5; cursor: default; }
.dsh-sk-empty {
  padding: 34px 20px 30px; text-align: center;
  color: var(--dsw-alias-label-secondary, #646a73);
  font-size: 12px; line-height: 20px;
}
.dsh-sk-emptyIcon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 42px; height: 42px; margin-bottom: 9px; border-radius: 14px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #247bbf) 10%, transparent);
  color: var(--dsw-alias-brand-primary, #247bbf);
}
.dsh-sk-emptyTitle { color: var(--dsw-alias-label-primary, #1f2329); font-size: 13px; font-weight: 500; }
.dsh-sk-emptyHint { margin-top: 3px; color: var(--dsw-alias-label-secondary, #646a73); font-size: 12px; }
.dsh-sk-inlineError { margin: 0 8px 7px; color: var(--dsw-alias-state-error-primary, #d54941); font-size: 12px; line-height: 18px; }
.dsh-sk-foot {
  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 8px 10px; border-top: 1px solid var(--dsw-alias-border-l1, rgba(31,35,41,.08));
}
.dsh-sk-footBtn {
  display: inline-flex; align-items: center; gap: 6px;
  min-height: 30px; padding: 4px 8px; border: 0; border-radius: 8px;
  background: transparent; color: var(--dsw-alias-label-secondary, #646a73);
  font: inherit; font-size: 12px; cursor: pointer;
}
.dsh-sk-footBtn:hover { color: var(--dsw-alias-label-primary, #1f2329); background: color-mix(in srgb, var(--dsw-alias-label-primary, #1f2329) 6%, transparent); }
.dsh-sk-footBtn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #247bbf); outline-offset: 1px; }

.dsh-sk-overlay {
  position: fixed; inset: 0; z-index: 2147483200;
  display: flex; align-items: center; justify-content: center;
  padding: 24px;
  background: rgba(15,23,42,.42);
  -webkit-backdrop-filter: blur(2px);
  backdrop-filter: blur(2px);
}
.dsh-sk-modal {
  display: flex; flex-direction: column;
  width: min(900px, 100%); max-height: min(84vh, 800px);
  overflow: hidden;
  border-radius: 18px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(31,35,41,.10));
  background: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-1, #fff));
  color: var(--dsw-alias-label-primary, #1f2329);
  box-shadow: 0 28px 90px -20px rgba(15,23,42,.5), 0 4px 14px rgba(15,23,42,.12);
  font-family: inherit;
}
.dsh-sk-modalImport { width: min(563px, 100%); }
.dsh-sk-mHead {
  flex: none; display: flex; align-items: center; gap: 10px;
  padding: 20px 22px 12px;
}
.dsh-sk-mTitle {
  margin: 0; font-size: 17px; line-height: 24px; font-weight: 600; letter-spacing: -.01em;
}
.dsh-sk-mActions { margin-left: auto; display: flex; align-items: center; gap: 8px; }
.dsh-sk-iconBtn {
  flex: none; width: 30px; height: 30px; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  border: 0; border-radius: 8px; background: transparent;
  color: var(--dsw-alias-label-secondary, #646a73); cursor: pointer; outline: 0;
}
.dsh-sk-iconBtn:hover { color: var(--dsw-alias-label-primary, #1f2329); background: color-mix(in srgb, var(--dsw-alias-label-primary, #1f2329) 7%, transparent); }
.dsh-sk-iconBtn:focus-visible { box-shadow: 0 0 0 2px var(--dsw-alias-brand-primary, #247bbf); }
.dsh-sk-importBtn {
  display: inline-flex; align-items: center; gap: 5px;
  height: 30px; padding: 0 10px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(31,35,41,.12)); border-radius: 8px;
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1, #fff) 85%, transparent);
  color: var(--dsw-alias-label-primary, #1f2329);
  font: inherit; font-size: 12px; cursor: pointer;
}
.dsh-sk-importBtn:hover { background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.08)); }
.dsh-sk-importBtn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #247bbf); outline-offset: 2px; }
.dsh-sk-modalBody {
  min-height: 0; overflow-y: auto; padding: 0 22px 22px;
}
.dsh-sk-dropzone {
  width: 100%; min-height: 158px; margin: 4px 0 0;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
  padding: 24px 18px;
  border: 1.5px dashed var(--dsw-alias-border-l2, #c9cdd4);
  border-radius: 12px;
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-2, #f7f8fa) 58%, transparent);
  color: var(--dsw-alias-label-primary, #1f2329);
  font: inherit; cursor: pointer; outline: 0;
  transition: border-color .16s, background .16s;
}
.dsh-sk-dropzone:hover, .dsh-sk-dropzone[data-drag="true"] {
  border-color: var(--dsw-alias-brand-primary, #247bbf);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #247bbf) 6%, transparent);
}
.dsh-sk-dropzone:focus-visible { box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-brand-primary, #247bbf) 24%, transparent); }
.dsh-sk-dropzone[data-busy="true"] { cursor: default; opacity: .9; }
.dsh-sk-uploadIcon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 44px; height: 44px; border-radius: 14px;
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #1f2329) 6%, transparent);
  color: var(--dsw-alias-label-secondary, #646a73);
}
.dsh-sk-dropText { font-size: 13px; line-height: 20px; }
.dsh-sk-reqs {
  margin-top: 14px; text-align: center;
  color: var(--dsw-alias-label-secondary, #646a73);
  font-size: 12px; line-height: 19px;
}
.dsh-sk-links {
  display: flex; justify-content: center; flex-wrap: wrap; gap: 14px;
  margin-top: 10px;
}
.dsh-sk-link {
  padding: 0; border: 0; background: transparent;
  color: var(--dsw-alias-brand-primary, #247bbf);
  font: inherit; font-size: 12px; line-height: 18px;
  cursor: pointer; text-decoration: underline; text-underline-offset: 3px;
}
.dsh-sk-link:disabled { opacity: .5; cursor: default; }
.dsh-sk-link:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #247bbf); outline-offset: 2px; border-radius: 4px; }
.dsh-sk-busyRow { display: inline-flex; align-items: center; gap: 7px; color: var(--dsw-alias-label-secondary, #646a73); font-size: 12px; }
.dsh-sk-spinner {
  width: 14px; height: 14px; border-radius: 50%;
  border: 2px solid color-mix(in srgb, currentColor 26%, transparent);
  border-top-color: currentColor;
  animation: dsh-sk-spin .8s linear infinite;
}
@keyframes dsh-sk-spin { to { transform: rotate(360deg); } }
.dsh-sk-status {
  margin-top: 12px; padding: 10px 12px;
  border-radius: 10px; font-size: 12px; line-height: 18px;
  overflow-wrap: anywhere;
}
.dsh-sk-status--error {
  color: var(--dsw-alias-state-error-primary, #d54941);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d54941) 9%, transparent);
}
.dsh-sk-status--warn {
  color: var(--dsw-alias-state-warn-primary, #e37318);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #e37318) 9%, transparent);
}
.dsh-sk-statusActions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.dsh-sk-smallBtn {
  min-height: 28px; padding: 3px 10px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(31,35,41,.12)); border-radius: 7px;
  background: var(--dsw-alias-bg-layer-1, #fff); color: var(--dsw-alias-label-primary, #1f2329);
  font: inherit; font-size: 12px; cursor: pointer;
}
.dsh-sk-smallBtn:hover { background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.08)); }
.dsh-sk-smallBtn--primary {
  border-color: transparent;
  background: var(--dsw-alias-brand-primary, #247bbf);
  color: #fff;
}
.dsh-sk-smallBtn--primary:hover { filter: brightness(1.06); background: var(--dsw-alias-brand-primary, #247bbf); }
.dsh-sk-smallBtn--danger { color: var(--dsw-alias-state-error-primary, #d54941); }
.dsh-sk-myCount { margin: 4px 0 12px; font-size: 13px; font-weight: 600; line-height: 20px; }
.dsh-sk-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.dsh-sk-card {
  position: relative; display: flex; flex-direction: column; gap: 9px;
  min-width: 0; min-height: 150px; padding: 14px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(31,35,41,.10)); border-radius: 14px;
  background: var(--dsw-alias-bg-layer-1, #fff);
  box-shadow: 0 1px 2px rgba(15,23,42,.04);
}
.dsh-sk-card[data-disabled="true"] { background: color-mix(in srgb, var(--dsw-alias-bg-layer-1, #fff) 78%, transparent); }
.dsh-sk-card[data-disabled="true"] .dsh-sk-avatar,
.dsh-sk-card[data-disabled="true"] .dsh-sk-cardName { opacity: .55; }
.dsh-sk-cardTop { display: flex; align-items: center; gap: 10px; min-width: 0; }
.dsh-sk-cardNameWrap { flex: 1; min-width: 0; }
.dsh-sk-cardName {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 13px; font-weight: 600; line-height: 18px; color: var(--dsw-alias-label-primary, #1f2329);
}
.dsh-sk-cardMeta { margin-top: 1px; font-size: 11px; line-height: 15px; color: var(--dsw-alias-label-secondary, #646a73); }
.dsh-sk-switch {
  flex: none; position: relative; width: 34px; height: 20px; padding: 0;
  border: 0; border-radius: 999px;
  background: var(--dsw-alias-state-idle-primary, #c9cdd4);
  cursor: pointer; outline: 0;
  transition: background .18s;
}
.dsh-sk-switch::after {
  content: ''; position: absolute; top: 2px; left: 2px;
  width: 16px; height: 16px; border-radius: 50%;
  background: #fff; box-shadow: 0 1px 2px rgba(15,23,42,.28);
  transition: transform .18s;
}
.dsh-sk-switch[aria-checked="true"] { background: var(--dsw-alias-state-success-primary, #2ba471); }
.dsh-sk-switch[aria-checked="true"]::after { transform: translateX(14px); }
.dsh-sk-switch:focus-visible { box-shadow: 0 0 0 2px var(--dsw-alias-brand-primary, #247bbf); }
.dsh-sk-switch:disabled { opacity: .55; cursor: default; }
.dsh-sk-cardDesc {
  display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical;
  overflow: hidden; overflow-wrap: anywhere;
  color: var(--dsw-alias-label-secondary, #646a73);
  font-size: 12px; line-height: 18px;
}
.dsh-sk-cardFoot {
  margin-top: auto; display: flex; align-items: center; justify-content: flex-end; gap: 6px;
}
.dsh-sk-delete {
  display: inline-flex; align-items: center; gap: 4px;
  min-height: 26px; padding: 2px 6px;
  border: 0; border-radius: 7px; background: transparent;
  color: var(--dsw-alias-label-secondary, #646a73);
  font: inherit; font-size: 11px; cursor: pointer; opacity: .75;
}
.dsh-sk-delete:hover { opacity: 1; color: var(--dsw-alias-state-error-primary, #d54941); background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d54941) 7%, transparent); }
.dsh-sk-delete:disabled { opacity: .45; cursor: default; }
.dsh-sk-confirm { display: flex; align-items: center; justify-content: flex-end; gap: 7px; flex-wrap: wrap; }
.dsh-sk-confirmText { color: var(--dsw-alias-state-error-primary, #d54941); font-size: 11px; line-height: 16px; }
.dsh-sk-emptyBox {
  padding: 44px 20px 38px; text-align: center;
  border: 1px dashed var(--dsw-alias-border-l1, rgba(31,35,41,.12)); border-radius: 14px;
  color: var(--dsw-alias-label-secondary, #646a73);
}
.dsh-sk-emptyBox .dsh-sk-emptyIcon { width: 48px; height: 48px; }
.dsh-sk-emptyBox h3 { margin: 0 0 4px; font-size: 14px; font-weight: 600; color: var(--dsw-alias-label-primary, #1f2329); }
.dsh-sk-emptyBox p { margin: 0 auto 14px; max-width: 340px; font-size: 12px; line-height: 19px; }
.dsh-sk-primaryBtn {
  min-height: 32px; padding: 5px 14px;
  border: 0; border-radius: 8px;
  background: var(--dsw-alias-brand-primary, #247bbf); color: #fff;
  font: inherit; font-size: 12px; cursor: pointer;
}
.dsh-sk-primaryBtn:hover { filter: brightness(1.06); }
.dsh-sk-flash {
  margin: 0 0 12px; padding: 9px 12px; border-radius: 9px;
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #2ba471) 10%, transparent);
  color: var(--dsw-alias-state-success-primary, #2ba471);
  font-size: 12px; line-height: 18px;
}
.dsh-sk-actionError {
  margin: 0 0 12px; padding: 9px 12px; border-radius: 9px;
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d54941) 9%, transparent);
  color: var(--dsw-alias-state-error-primary, #d54941);
  font-size: 12px; line-height: 18px;
}
.dsh-sk-loading { padding: 30px 14px; text-align: center; color: var(--dsw-alias-label-secondary, #646a73); font-size: 12px; }
.dsh-sk-loadingRow { display: inline-flex; align-items: center; gap: 8px; }
.dsh-sk-path {
  margin-top: 14px; padding-top: 10px;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(31,35,41,.08));
  color: var(--dsw-alias-label-secondary, #646a73); font-size: 11px; line-height: 16px;
  overflow-wrap: anywhere;
}
.dsh-sk-path code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; }
.dsh-sk-problems {
  margin-top: 14px; padding: 10px 12px; border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary, #e37318) 28%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #e37318) 7%, transparent);
  color: var(--dsw-alias-state-warn-primary, #e37318);
  font-size: 11px; line-height: 17px;
}
.dsh-sk-problemsTitle { font-weight: 600; margin-bottom: 3px; }
.dsh-sk-problem { display: flex; gap: 6px; flex-wrap: wrap; overflow-wrap: anywhere; }
.dsh-sk-problem code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-weight: 600; }
.dsh-sk-visually-hidden {
  position: absolute; width: 1px; height: 1px; overflow: hidden;
  clip: rect(0 0 0 0); white-space: nowrap;
}

@media (max-width: 760px) {
  .dsh-sk-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .dsh-sk-overlay { padding: 16px; }
  .dsh-sk-mHead { padding: 17px 18px 10px; }
  .dsh-sk-modalBody { padding: 0 18px 18px; }
}
@media (max-width: 520px) {
  .dsh-sk-grid { grid-template-columns: minmax(0, 1fr); }
  .dsh-sk-modal { max-height: 88vh; }
  .dsh-sk-dropzone { min-height: 140px; }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-sk-toggle, .dsh-sk-row, .dsh-sk-switch, .dsh-sk-switch::after, .dsh-sk-spinner { transition: none; animation: none; }
}
`

    // ---------- helpers ----------
    function request (pathname, options = {}) {
      const hasBody = options.body !== undefined
      return fetch(API + pathname, {
        method: options.method || 'GET',
        cache: 'no-store',
        headers: hasBody ? { 'content-type': 'application/json' } : undefined,
        body: hasBody ? JSON.stringify(options.body) : undefined,
      }).then(async res => {
        const text = await res.text()
        let data = {}
        try { data = text ? JSON.parse(text) : {} } catch { /* non-JSON */ }
        if (!res.ok || data.ok === false) {
          const err = new Error(data.error || `HTTP ${res.status}`)
          err.code = data.code
          err.status = res.status
          err.data = data
          throw err
        }
        return data
      })
    }

    function colorOf (name) {
      let hash = 0
      for (let i = 0; i < name.length; i++) hash = ((hash * 31) + name.charCodeAt(i)) >>> 0
      return AVATAR_COLORS[hash % AVATAR_COLORS.length]
    }

    function avatarLetter (name) {
      const m = String(name || '').match(/[A-Za-z0-9]/)
      return (m ? m[0] : '技').toUpperCase()
    }

    function Avatar ({ name, size = 30 }) {
      const c = colorOf(String(name || ''))
      return h('span', {
        className: 'dsh-sk-avatar',
        'aria-hidden': 'true',
        style: {
          width: size, height: size,
          borderRadius: Math.round(size * 0.3),
          background: c.bg,
          color: c.fg,
          fontSize: Math.round(size * 0.42),
        },
      }, avatarLetter(name))
    }

    function focusComposer (sessionId) {
      try {
        const editors = Array.from(document.querySelectorAll('[data-lexical-editor="true"]'))
        const sessionEditors = editors.filter(el => el.closest?.('[data-conversation-session]'))
        let el = null
        if (sessionEditors.length) {
          el = sessionEditors.find(node =>
            node.closest('[data-conversation-session]')?.dataset?.conversationSession === sessionId &&
            node.closest('[data-composer-seat]'))
        } else if (editors.length === 1) {
          el = editors[0]
        }
        if (!el) return
        el.focus({ preventScroll: true })
        const editor = el.__lexicalEditor
        if (editor && typeof editor.focus === 'function') editor.focus()
      } catch { /* 输入框已经被卸载/切换 */ }
    }

    function insertChip (sessionId, inputActions, name) {
      const ia = inputActions
      if (!ia || typeof ia.captureInsertion !== 'function') return false
      let ok = false
      try {
        const span = ia.captureInsertion()
        // 先把焦点交回编辑器，Lexical 的引用插入在失焦时可能被延迟应用。
        focusComposer(sessionId)
        if (chipReady) {
          const binding = sessionsApi?.binding?.(sessionId)
          const actx = binding?.ctx
          if (actx && typeof actx.bail === 'function') {
            try {
              ok = actx.bail(actx, 'slash/input-insert-reference', {
                reference: {
                  source: CHIP_SOURCE,
                  ref: name,
                  label: name,
                  clipboardText: '/' + name,
                },
                span,
              }) === true
            } catch { ok = false }
          }
        }
        if (!ok && typeof ia.insertText === 'function') {
          // 降级：仍然保留显式引用语义；前后空格让 native /name 手势稳定命中
          ok = ia.insertText(' /' + name + ' ', span) === true
        }
      } catch {
        ok = false
      }
      if (ok) {
        setTimeout(() => focusComposer(sessionId), 0)
      }
      return ok
    }

    function isJunkPath (pathStr) {
      return String(pathStr).split('/').some(seg => JUNK_SEGMENTS.has(seg) || JUNK_FILES.has(seg) || seg.startsWith('._'))
    }

    function validateFileItems (items) {
      const filtered = items.filter(item => item && item.file && !isJunkPath(item.path))
      if (!filtered.length) throw new Error('没有可导入的文件')
      if (filtered.length > MAX_FILES) throw new Error(`文件数超过上限（${MAX_FILES}）`)
      let total = 0
      for (const item of filtered) {
        if (item.file.size > MAX_FILE_BYTES) throw new Error(`文件太大：${item.path}`)
        total += item.file.size
        if (total > MAX_TOTAL_BYTES) throw new Error(`文件总大小超过上限（${Math.round(MAX_TOTAL_BYTES / 1024 / 1024)} MB）`)
      }
      return filtered
    }

    function fileToBase64 (file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
          const result = String(reader.result || '')
          const comma = result.indexOf(',')
          resolve(comma >= 0 ? result.slice(comma + 1) : result)
        }
        reader.onerror = () => reject(new Error('读取文件失败'))
        reader.readAsDataURL(file)
      })
    }

    function isZipName (name) { return /\.zip$/i.test(String(name || '')) }
    function isMdName (name) { return /\.(md|markdown)$/i.test(String(name || '')) }

    function hiddenInputProps (ref, onChange, accept, multiple = false) {
      return {
        ref,
        type: 'file',
        accept,
        multiple,
        style: { display: 'none' },
        onChange,
      }
    }

    // ---------- icons ----------
    function IconSkill ({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' },
        h('path', { d: ICON_SKILL_PATH, fill: 'currentColor' }),
        h('path', { d: ICON_SKILL_PATH_2, fill: 'currentColor', opacity: '.55' }))
    }
    function IconSearch ({ size = 15 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', 'aria-hidden': 'true', focusable: 'false' },
        h('circle', { cx: 7, cy: 7, r: 4.3 }),
        h('path', { d: 'M10.2 10.2 14 14' }))
    }
    function IconPin ({ size = 15, filled = false }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: 'false' },
        h('path', {
          d: 'M9.4 2.1l4.5 4.5-1.3 1.3-1.5-.3-2.2 2.2.3 2.3-1.1 1.1-2.7-2.7-3.4 3.4-.7-.7 3.4-3.4-2.7-2.7 1.1-1.1 2.3.3 2.2-2.2-.3-1.5 1.1-1.3Z',
          fill: filled ? 'currentColor' : 'none',
        }))
    }
    function IconPlus ({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', 'aria-hidden': 'true', focusable: 'false' },
        h('path', { d: 'M8 3v10M3 8h10' }))
    }
    function IconGrid ({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.35, strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: 'false' },
        h('rect', { x: 2.2, y: 2.2, width: 4.8, height: 4.8, rx: 1.1 }),
        h('rect', { x: 9, y: 2.2, width: 4.8, height: 4.8, rx: 1.1 }),
        h('rect', { x: 2.2, y: 9, width: 4.8, height: 4.8, rx: 1.1 }),
        h('rect', { x: 9, y: 9, width: 4.8, height: 4.8, rx: 1.1 }))
    }
    function IconClose ({ size = 15 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', 'aria-hidden': 'true', focusable: 'false' },
        h('path', { d: 'M4 4l8 8M12 4l-8 8' }))
    }
    function IconUpload ({ size = 28 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: 'false' },
        h('path', { d: 'M12 16V4.5' }),
        h('path', { d: 'M7.5 9 12 4.5 16.5 9' }),
        h('path', { d: 'M4 15.5v3A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5v-3' }))
    }
    function IconTrash ({ size = 13 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: 'false' },
        h('path', { d: 'M3.5 4.5h9M6 4.5V3.2h4v1.3M5 4.5l.6 8.2a1 1 0 0 0 1 .9h2.8a1 1 0 0 0 1-.9l.6-8.2' }),
        h('path', { d: 'M7 6.8v2.6M9 6.8v2.6' }))
    }

    // ---------- modal shell ----------
    function ModalShell ({ title, onClose, children, widthClass = '' }) {
      const panelRef = useRef(null)
      const closeRef = useRef(onClose)
      closeRef.current = onClose
      useEffect(() => {
        const previous = document.activeElement
        const previousOverflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        const panel = panelRef.current
        const timer = setTimeout(() => {
          try {
            const target = panel?.querySelector('[data-autofocus="true"]') || panel
            target?.focus?.({ preventScroll: true })
          } catch { /* ignore */ }
        }, 0)
        const focusables = () => {
          if (!panel) return []
          return Array.from(panel.querySelectorAll('button:not([disabled]), input:not([type="hidden"]):not([disabled]), [href], [tabindex]:not([tabindex="-1"])'))
            .filter(el => el.getClientRects().length > 0)
        }
        const onKey = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            closeRef.current?.()
            return
          }
          if (event.key !== 'Tab') return
          const list = focusables()
          if (!list.length) { event.preventDefault(); panel?.focus?.(); return }
          const first = list[0]
          const last = list[list.length - 1]
          const active = document.activeElement
          if (event.shiftKey && (active === first || !panel?.contains(active))) {
            event.preventDefault(); last.focus()
          } else if (!event.shiftKey && (active === last || !panel?.contains(active))) {
            event.preventDefault(); first.focus()
          }
        }
        document.addEventListener('keydown', onKey, true)
        return () => {
          clearTimeout(timer)
          document.removeEventListener('keydown', onKey, true)
          document.body.style.overflow = previousOverflow
          try { previous?.isConnected && previous.focus?.({ preventScroll: true }) } catch { /* ignore */ }
        }
      }, [])

      return h('div', {
        className: 'dsh-sk-overlay',
        onMouseDown: event => { if (event.target === event.currentTarget) onClose?.() },
        onDragOver: event => event.preventDefault(),
        onDrop: event => event.preventDefault(),
      }, h('div', {
        ref: panelRef,
        className: `dsh-sk-modal ${widthClass}`,
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': title,
        tabIndex: -1,
      },
      h('div', { className: 'dsh-sk-mHead' },
        h('h2', { className: 'dsh-sk-mTitle' }, title),
        h('div', { className: 'dsh-sk-mActions' }, children?.actions),
        h('button', {
          type: 'button',
          className: 'dsh-sk-iconBtn',
          'data-autofocus': 'true',
          'aria-label': '关闭',
          title: '关闭',
          onClick: () => onClose?.(),
        }, h(IconClose))),
      children?.body))
    }

    // ---------- dropdown ----------
    function dropdownPosition (button) {
      if (!button) return null
      const rect = button.getBoundingClientRect()
      const width = Math.min(392, window.innerWidth - 16)
      const left = Math.max(8, Math.min(window.innerWidth - width - 8, Math.round(rect.left)))
      const aboveSpace = Math.max(0, rect.top - 16)
      const belowSpace = Math.max(0, window.innerHeight - rect.bottom - 16)
      const above = aboveSpace >= 240 || aboveSpace >= belowSpace
      return {
        left,
        width,
        maxHeight: Math.max(190, Math.min(460, above ? aboveSpace : belowSpace)),
        ...(above
          ? { bottom: Math.round(window.innerHeight - rect.top + 8) }
          : { top: Math.round(rect.bottom + 8) }),
      }
    }

    function SkillsDropdown ({
      anchorRef, skills, loading, error, actionError, onRetry, onClose, onPick, onPin, onOpenImport, onOpenManage,
    }) {
      const panelRef = useRef(null)
      const searchRef = useRef(null)
      const listRef = useRef(null)
      const [query, setQuery] = useState('')
      const [active, setActive] = useState(0)
      const [pos, setPos] = useState(() => dropdownPosition(anchorRef.current))
      const [pinBusy, setPinBusy] = useState('')
      const [pinError, setPinError] = useState('')
      const pointerPicked = useRef(false)

      const updatePosition = useCallback(() => {
        setPos(dropdownPosition(anchorRef.current))
      }, [anchorRef])

      useLayoutEffect(() => {
        updatePosition()
        const onResize = () => updatePosition()
        const onScroll = event => {
          if (panelRef.current && event.target instanceof Node && panelRef.current.contains(event.target)) return
          updatePosition()
        }
        window.addEventListener('resize', onResize)
        document.addEventListener('scroll', onScroll, true)
        return () => {
          window.removeEventListener('resize', onResize)
          document.removeEventListener('scroll', onScroll, true)
        }
      }, [updatePosition])

      useLayoutEffect(() => {
        try { searchRef.current?.focus({ preventScroll: true }) } catch { /* ignore */ }
      }, [])

      useEffect(() => {
        const onPointerDown = event => {
          if (panelRef.current?.contains(event.target)) return
          if (anchorRef.current?.contains(event.target)) return
          onClose?.()
        }
        const onKey = event => {
          if (event.key === 'Escape') { event.preventDefault(); onClose?.() }
        }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKey, true)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKey, true)
        }
      }, [anchorRef, onClose])

      const filtered = React.useMemo(() => {
        const q = query.trim().toLowerCase()
        return (Array.isArray(skills) ? skills : [])
          .filter(skill => skill.enabled !== false)
          .filter(skill => !q || String(skill.name).toLowerCase().includes(q) || String(skill.description || '').toLowerCase().includes(q))
          .slice()
          .sort((a, b) => {
            if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1
            return String(a.name).localeCompare(String(b.name))
          })
      }, [skills, query])

      useEffect(() => {
        setActive(0)
      }, [query])

      useEffect(() => {
        setActive(index => Math.max(0, Math.min(index, Math.max(0, filtered.length - 1))))
      }, [filtered.length])

      useEffect(() => {
        const el = listRef.current?.querySelector(`[data-index="${active}"]`)
        try { el?.scrollIntoView({ block: 'nearest' }) } catch { /* ignore */ }
      }, [active])

      if (!pos) return null

      const onSearchKeyDown = event => {
        if (event.nativeEvent?.isComposing) return
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          if (!filtered.length) return
          setActive(index => (index + 1) % filtered.length)
        } else if (event.key === 'ArrowUp') {
          event.preventDefault()
          if (!filtered.length) return
          setActive(index => (index - 1 + filtered.length) % filtered.length)
        } else if (event.key === 'Enter') {
          const item = filtered[active]
          if (item) { event.preventDefault(); onPick?.(item.name) }
        }
      }

      const togglePin = async skill => {
        if (pinBusy) return
        setPinError('')
        setPinBusy(skill.name)
        try {
          await onPin?.(skill.name, !skill.pinned)
        } catch (e) {
          setPinError(e?.message || '钉选失败')
        } finally {
          setPinBusy('')
        }
      }

      return h('div', {
        ref: panelRef,
        className: 'dsh-sk-pop',
        role: 'dialog',
        'aria-label': '技能',
        style: {
          left: pos.left,
          width: pos.width,
          maxHeight: pos.maxHeight,
          ...(pos.top !== undefined ? { top: pos.top } : { bottom: pos.bottom }),
        },
      },
      h('div', { className: 'dsh-sk-searchRow' },
        h(IconSearch),
        h('input', {
          ref: searchRef,
          className: 'dsh-sk-searchInput',
          value: query,
          placeholder: '搜索技能',
          'aria-label': '搜索技能',
          'aria-controls': 'dsh-sk-skill-list',
          'aria-activedescendant': filtered[active] ? `dsh-sk-option-${active}` : undefined,
          spellCheck: false,
          autoFocus: true,
          onChange: event => setQuery(event.target.value),
          onKeyDown: onSearchKeyDown,
        })),
      (error && skills.length) ? h('div', { className: 'dsh-sk-inlineError', role: 'alert' }, error) : null,
      h('div', { ref: listRef, id: 'dsh-sk-skill-list', className: 'dsh-sk-popList', role: 'listbox', 'aria-label': '技能列表' },
        loading && !skills.length
          ? h('div', { className: 'dsh-sk-loading' }, h('span', { className: 'dsh-sk-loadingRow' }, h('span', { className: 'dsh-sk-spinner' }), '正在加载…'))
          : error && !skills.length
            ? h('div', { className: 'dsh-sk-empty' },
              h('div', { className: 'dsh-sk-emptyTitle' }, '加载技能失败'),
              h('div', { className: 'dsh-sk-emptyHint' }, error),
              h('button', { type: 'button', className: 'dsh-sk-smallBtn', style: { marginTop: 10 }, onClick: onRetry }, '重试'))
            : !filtered.length
              ? h('div', { className: 'dsh-sk-empty' },
                h('span', { className: 'dsh-sk-emptyIcon' }, h(IconSkill, { size: 20 })),
                h('div', { className: 'dsh-sk-emptyTitle' }, skills.length ? '没有找到匹配的技能' : '还没有技能'),
                h('div', { className: 'dsh-sk-emptyHint' }, skills.length
                  ? '换个关键词试试'
                  : '点下方「添加更多技能」导入文件夹、ZIP 或 .md'))
              : filtered.map((skill, index) => h('div', {
                key: skill.name,
                className: 'dsh-sk-row',
                'data-index': index,
                'data-active': index === active || undefined,
              },
              h('button', {
                type: 'button',
                role: 'option',
                id: `dsh-sk-option-${index}`,
                'aria-selected': index === active,
                className: 'dsh-sk-rowMain',
                title: skill.description || skill.name,
                onMouseEnter: () => setActive(index),
                onPointerDown: event => {
                  if (event.pointerType === 'mouse' && event.button !== 0) return
                  event.preventDefault()
                  event.stopPropagation()
                  pointerPicked.current = true
                  onPick?.(skill.name)
                  setTimeout(() => { pointerPicked.current = false }, 400)
                },
                onClick: () => {
                  if (pointerPicked.current) { pointerPicked.current = false; return }
                  onPick?.(skill.name)
                },
              },
              h(Avatar, { name: skill.name, size: 30 }),
              h('span', { className: 'dsh-sk-rowText' },
                h('span', { className: 'dsh-sk-skillName' }, skill.name),
                h('span', { className: 'dsh-sk-skillDesc' }, skill.description || '（无描述）'))),
              h('button', {
                type: 'button',
                className: 'dsh-sk-pin',
                title: skill.pinned ? '取消钉选' : '钉选',
                'aria-label': skill.pinned ? `取消钉选 ${skill.name}` : `钉选 ${skill.name}`,
                'aria-pressed': !!skill.pinned,
                disabled: pinBusy === skill.name,
                onMouseDown: event => event.preventDefault(),
                onClick: event => { event.stopPropagation(); togglePin(skill) },
              }, h(IconPin, { filled: !!skill.pinned, size: 14 }))))),
      (actionError || pinError)
        ? h('div', { className: 'dsh-sk-inlineError' }, actionError || pinError)
        : null,
      h('div', { className: 'dsh-sk-foot' },
        h('button', { type: 'button', className: 'dsh-sk-footBtn', onClick: onOpenImport },
          h(IconPlus, { size: 14 }), '添加更多技能'),
        h('button', { type: 'button', className: 'dsh-sk-footBtn', onClick: onOpenManage },
          h(IconGrid, { size: 14 }), '我的技能')))
    }

    // ---------- import modal ----------
    function ImportModal ({ onClose, onImported, sessionId }) {
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [conflict, setConflict] = useState(null)
      const [dragActive, setDragActive] = useState(false)
      const folderInput = useRef(null)
      const zipInput = useRef(null)
      const mdInput = useRef(null)
      const dropDepth = useRef(0)
      const alive = useRef(true)

      useEffect(() => () => { alive.current = false }, [])
      useEffect(() => {
        const el = folderInput.current
        if (!el) return
        el.webkitdirectory = true
        el.multiple = true
        el.setAttribute('webkitdirectory', '')
        el.setAttribute('directory', '')
      }, [])

      const chooseFolder = () => {
        if (busy) return
        try { folderInput.current?.click() } catch { /* ignore */ }
      }

      const readFileItems = async items => {
        const checked = validateFileItems(items)
        const out = []
        for (const item of checked) {
          const dataBase64 = await fileToBase64(item.file)
          out.push({ path: String(item.path || item.file.name).replace(/\\/g, '/'), dataBase64 })
        }
        return out
      }

      const doImport = async (payload, overwrite = false) => {
        if (!alive.current) return
        setBusy(true)
        setError('')
        setConflict(null)
        try {
          const data = await request('/import', { method: 'POST', body: { ...payload, overwrite, sessionId } })
          if (!alive.current) return
          setBusy(false)
          onImported?.(data)
        } catch (e) {
          if (!alive.current) return
          setBusy(false)
          if (e?.code === 'SKILL_EXISTS') {
            setConflict({ name: e?.data?.name || '', payload })
            setError('')
          } else {
            setError(e?.message || '导入失败')
          }
        }
      }

      const submitZip = async file => {
        try {
          if (!isZipName(file.name)) throw new Error('请选择 .zip 文件')
          if (file.size > MAX_ZIP_BYTES) throw new Error(`ZIP 文件太大（上限 ${Math.round(MAX_ZIP_BYTES / 1024 / 1024)} MB）`)
          if (!alive.current) return
          setBusy(true); setError(''); setConflict(null)
          const dataBase64 = await fileToBase64(file)
          if (!alive.current) return
          setBusy(false)
          await doImport({ kind: 'zip', zipBase64: dataBase64 }, false)
        } catch (e) {
          if (!alive.current) return
          setBusy(false)
          setError(e?.message || '读取 ZIP 失败')
        }
      }

      const submitMd = async file => {
        try {
          if (!isMdName(file.name)) throw new Error('请选择 .md 文件')
          if (file.size > MAX_FILE_BYTES) throw new Error('文件太大')
          const items = validateFileItems([{ file, path: file.name }])
          if (!items.length) throw new Error('没有可导入的文件')
          setBusy(true); setError(''); setConflict(null)
          const dataBase64 = await fileToBase64(file)
          if (!alive.current) return
          setBusy(false)
          await doImport({ kind: 'files', files: [{ path: file.name, dataBase64 }] }, false)
        } catch (e) {
          if (!alive.current) return
          setBusy(false)
          setError(e?.message || '读取 .md 失败')
        }
      }

      const submitFiles = async items => {
        try {
          const checked = validateFileItems(items)
          if (!checked.length) throw new Error('没有可导入的文件')
          const mdOnly = checked.every(item => isMdName(item.file.name)) && checked.every(item => !String(item.path).includes('/'))
          if (mdOnly && checked.length > 1) throw new Error('一次只能导入一个技能：请只选择一个 .md 文件，或导入文件夹。')
          if (checked.length === 1 && mdOnly) {
            await submitMd(checked[0].file)
            return
          }
          setBusy(true); setError(''); setConflict(null)
          const files = await readFileItems(checked)
          if (!alive.current) return
          setBusy(false)
          await doImport({ kind: 'files', files }, false)
        } catch (e) {
          if (!alive.current) return
          setBusy(false)
          setError(e?.message || '读取文件失败')
        }
      }

      const walkEntry = async (entry, prefix, out) => {
        if (!entry) return
        const name = entry.name || ''
        if (!name || isJunkPath(prefix + name)) return
        if (entry.isFile) {
          const file = await new Promise((resolve, reject) => entry.file(resolve, reject))
          out.push({ path: prefix + name, file })
          return
        }
        if (!entry.isDirectory) return
        const reader = entry.createReader()
        const readBatch = () => new Promise((resolve, reject) => reader.readEntries(resolve, reject))
        while (true) {
          const batch = await readBatch()
          if (!batch.length) break
          for (const child of batch) await walkEntry(child, prefix + name + '/', out)
        }
      }

      const handleDroppedItems = async dataTransfer => {
        const roots = []
        const items = Array.from(dataTransfer?.items || [])
        for (const item of items) {
          if (item.kind !== 'file') continue
          const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null
          const file = typeof item.getAsFile === 'function' ? item.getAsFile() : null
          if (entry) roots.push({ entry })
          else if (file) roots.push({ file })
        }
        if (!roots.length) {
          const files = Array.from(dataTransfer?.files || [])
          for (const file of files) roots.push({ file })
        }
        if (!roots.length) throw new Error('没有可导入的文件')

        // 单一顶层 .zip / .md 文件直接处理
        if (roots.length === 1) {
          const root = roots[0]
          const rootEntryFile = root.entry?.isFile ? root.entry : null
          if (root.file || rootEntryFile) {
            const file = root.file || await new Promise((resolve, reject) => rootEntryFile.file(resolve, reject))
            if (isZipName(file.name)) { await submitZip(file); return }
            if (isMdName(file.name)) { await submitMd(file); return }
            if (!rootEntryFile && !root.file) throw new Error('请拖入文件夹、ZIP 或 .md 文件')
            if (rootEntryFile) {
              // 单个普通文件：当作平铺文件集合；没有 SKILL.md 时服务端会报错
              await submitFiles([{ path: file.name, file }])
              return
            }
          }
        }

        const hasZip = roots.some(root => root.file && isZipName(root.file.name)) ||
          roots.some(root => root.entry?.isFile && isZipName(root.entry.name))
        if (hasZip) throw new Error('一次只能导入一个 ZIP 文件')

        const out = []
        for (const root of roots) {
          if (root.entry) await walkEntry(root.entry, '', out)
          else if (root.file) out.push({ path: root.file.name, file: root.file })
        }
        await submitFiles(out)
      }

      const onFolderChange = async event => {
        const files = Array.from(event.target.files || [])
        event.target.value = ''
        if (!files.length) return
        try {
          await submitFiles(files.map(file => ({ file, path: file.webkitRelativePath || file.name })))
        } catch (e) {
          setError(e?.message || '读取文件夹失败')
        }
      }

      const onZipChange = async event => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (!file) return
        if (!isZipName(file.name)) { setError('请选择 .zip 文件'); return }
        await submitZip(file)
      }

      const onMdChange = async event => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (!file) return
        if (!isMdName(file.name)) { setError('请选择 .md 文件'); return }
        await submitMd(file)
      }

      const onDrop = async event => {
        event.preventDefault()
        event.stopPropagation()
        dropDepth.current = 0
        setDragActive(false)
        if (busy) return
        try {
          await handleDroppedItems(event.dataTransfer)
        } catch (e) {
          if (alive.current) setError(e?.message || '导入失败')
        }
      }

      return h(ModalShell, {
        title: '导入技能',
        onClose,
        widthClass: 'dsh-sk-modalImport',
        children: {
          body: h('div', { className: 'dsh-sk-modalBody' },
            h('div', {
              className: 'dsh-sk-dropzone',
              role: 'button',
              tabIndex: 0,
              'aria-disabled': busy ? 'true' : undefined,
              'data-busy': busy ? 'true' : undefined,
              'data-drag': dragActive ? 'true' : undefined,
              onClick: chooseFolder,
              onKeyDown: event => {
                if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); chooseFolder() }
              },
              onDragEnter: event => {
                event.preventDefault(); event.stopPropagation()
                if (busy) return
                dropDepth.current += 1
                setDragActive(true)
              },
              onDragOver: event => {
                event.preventDefault(); event.stopPropagation()
                if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
              },
              onDragLeave: event => {
                event.preventDefault(); event.stopPropagation()
                dropDepth.current = Math.max(0, dropDepth.current - 1)
                if (!dropDepth.current) setDragActive(false)
              },
              onDrop,
            },
            h('span', { className: 'dsh-sk-uploadIcon' }, h(IconUpload, { size: 27 })),
            h('span', { className: 'dsh-sk-dropText' }, busy ? '正在导入…' : '拖拽文件夹或点击上传'),
            busy ? h('span', { className: 'dsh-sk-busyRow' }, h('span', { className: 'dsh-sk-spinner' }), '处理中，请稍候') : null),
          h('div', { className: 'dsh-sk-reqs' },
            h('div', null, '文件夹或者.zip需要包含SKILL.md文件'),
            h('div', null, '.md 文件需包含 YAML 格式的技能名称和描述')),
          h('div', { className: 'dsh-sk-links' },
            h('button', { type: 'button', className: 'dsh-sk-link', disabled: busy, onClick: () => zipInput.current?.click() }, '选择 ZIP 文件'),
            h('button', { type: 'button', className: 'dsh-sk-link', disabled: busy, onClick: () => mdInput.current?.click() }, '选择 .md 文件')),
          error ? h('div', { role: 'alert', className: 'dsh-sk-status dsh-sk-status--error' }, error) : null,
          conflict ? h('div', { role: 'alert', className: 'dsh-sk-status dsh-sk-status--warn' },
            `已存在同名技能${conflict.name ? `「${conflict.name}」` : ''}。覆盖会永久删除旧版本。`,
            h('div', { className: 'dsh-sk-statusActions' },
              h('button', { type: 'button', className: 'dsh-sk-smallBtn dsh-sk-smallBtn--primary', disabled: busy, onClick: () => doImport(conflict.payload, true) }, '覆盖安装'),
              h('button', { type: 'button', className: 'dsh-sk-smallBtn', disabled: busy, onClick: () => setConflict(null) }, '取消')))
            : null,
          h('input', hiddenInputProps(folderInput, onFolderChange, undefined, true)),
          h('input', hiddenInputProps(zipInput, onZipChange, '.zip,application/zip')),
          h('input', hiddenInputProps(mdInput, onMdChange, '.md,.markdown,text/markdown')))
        },
      })
    }

    // ---------- my skills modal ----------
    function MySkillsModal ({ skills, problems, loading, error, flash, rootPath, onRetry, onClose, onImport, onToggle, onDelete }) {
      const [busyName, setBusyName] = useState('')
      const [actionError, setActionError] = useState('')
      const [confirmDelete, setConfirmDelete] = useState('')

      const doToggle = async skill => {
        if (busyName) return
        setActionError('')
        setBusyName(skill.name)
        try {
          await onToggle?.(skill.name, skill.enabled === false)
        } catch (e) {
          setActionError(e?.message || '切换失败')
        } finally {
          setBusyName('')
        }
      }

      const doDelete = async name => {
        if (busyName) return
        setActionError('')
        setBusyName(name)
        try {
          await onDelete?.(name)
          setConfirmDelete('')
        } catch (e) {
          setActionError(e?.message || '删除失败')
        } finally {
          setBusyName('')
        }
      }

      const body = h('div', { className: 'dsh-sk-modalBody' },
        flash ? h('div', { className: 'dsh-sk-flash' }, flash) : null,
        actionError ? h('div', { role: 'alert', className: 'dsh-sk-actionError' }, actionError) : null,
        (error && skills.length) ? h('div', { role: 'alert', className: 'dsh-sk-actionError' }, error) : null,
        h('div', { className: 'dsh-sk-myCount' }, `用户自定义 (${skills.length})`),
        loading && !skills.length
          ? h('div', { className: 'dsh-sk-loading' }, h('span', { className: 'dsh-sk-loadingRow' }, h('span', { className: 'dsh-sk-spinner' }), '正在加载…'))
          : error && !skills.length
            ? h('div', { className: 'dsh-sk-emptyBox' },
              h('h3', null, '加载技能失败'),
              h('p', null, error),
              h('button', { type: 'button', className: 'dsh-sk-primaryBtn', onClick: onRetry }, '重试'))
            : !skills.length
              ? h('div', { className: 'dsh-sk-emptyBox' },
                h('span', { className: 'dsh-sk-emptyIcon' }, h(IconSkill, { size: 22 })),
                h('h3', null, '还没有自定义技能'),
                h('p', null, '导入一个包含 SKILL.md 的文件夹、ZIP，或一个带 YAML 名称和描述的 .md 文件。'),
                h('button', { type: 'button', className: 'dsh-sk-primaryBtn', onClick: onImport }, '导入技能'))
              : h('div', { className: 'dsh-sk-grid' }, skills.map(skill => {
                const disabled = skill.enabled === false
                const confirming = confirmDelete === skill.name
                return h('div', {
                  key: skill.name,
                  className: 'dsh-sk-card',
                  'data-disabled': disabled ? 'true' : undefined,
                },
                h('div', { className: 'dsh-sk-cardTop' },
                  h(Avatar, { name: skill.name, size: 38 }),
                  h('div', { className: 'dsh-sk-cardNameWrap' },
                    h('div', { className: 'dsh-sk-cardName', title: skill.name }, skill.name),
                    h('div', { className: 'dsh-sk-cardMeta' }, disabled ? '已停用' : '已启用')),
                  h('button', {
                    type: 'button',
                    role: 'switch',
                    className: 'dsh-sk-switch',
                    'aria-checked': !disabled,
                    'aria-label': `${disabled ? '启用' : '停用'}技能 ${skill.name}`,
                    title: disabled ? '启用技能' : '停用技能',
                    disabled: busyName === skill.name,
                    onClick: () => doToggle(skill),
                  })),
                h('div', { className: 'dsh-sk-cardDesc', title: skill.description || '' }, skill.description || '（无描述）'),
                h('div', { className: 'dsh-sk-cardFoot' },
                  confirming
                    ? h('div', { className: 'dsh-sk-confirm' },
                      h('span', { className: 'dsh-sk-confirmText' }, '删除后无法恢复'),
                      h('button', { type: 'button', className: 'dsh-sk-smallBtn', disabled: !!busyName, onClick: () => setConfirmDelete('') }, '取消'),
                      h('button', { type: 'button', className: 'dsh-sk-smallBtn dsh-sk-smallBtn--danger', disabled: !!busyName, onClick: () => doDelete(skill.name) }, '删除'))
                    : h('button', {
                      type: 'button',
                      className: 'dsh-sk-delete',
                      title: `删除 ${skill.name}`,
                      disabled: busyName === skill.name,
                      onClick: () => setConfirmDelete(skill.name),
                    }, h(IconTrash, { size: 13 }), '删除')))
              })),
        Array.isArray(problems) && problems.length
          ? h('div', { className: 'dsh-sk-problems' },
            h('div', { className: 'dsh-sk-problemsTitle' }, `有 ${problems.length} 个技能无法读取`),
            problems.map(problem => h('div', { key: problem.folder, className: 'dsh-sk-problem' },
              h('code', null, problem.folder),
              h('span', null, problem.error))))
          : null,
        rootPath ? h('div', { className: 'dsh-sk-path' }, '技能保存在 ', h('code', null, rootPath), '（全局，仅本插件管理）') : null)

      return h(ModalShell, {
        title: '我的技能',
        onClose,
        children: {
          actions: h('button', { type: 'button', className: 'dsh-sk-importBtn', onClick: onImport },
            h(IconPlus, { size: 13 }), '导入技能'),
          body,
        },
      })
    }

    // ---------- main button ----------
    function SkillsButton (props) {
      const { sessionId, inputActions } = props
      const btnRef = useRef(null)
      const loadSeq = useRef(0)
      const snapshotRef = useRef('')
      const lastLoadedRef = useRef(0)
      const pointerToggled = useRef(false)
      const [view, setView] = useState(null)
      const [skills, setSkills] = useState([])
      const [problems, setProblems] = useState([])
      const [rootPath, setRootPath] = useState('')
      const [loading, setLoading] = useState(false)
      const [loadError, setLoadError] = useState('')
      const [actionError, setActionError] = useState('')
      const [flash, setFlash] = useState('')
      const [importFrom, setImportFrom] = useState(null)

      const loadSkills = useCallback(async (quiet = false) => {
        const seq = ++loadSeq.current
        if (!quiet) setLoading(true)
        try {
          const data = await request('/skills')
          if (seq !== loadSeq.current) return
          const nextSkills = Array.isArray(data.skills) ? data.skills : []
          const nextProblems = Array.isArray(data.problems) ? data.problems : []
          const snapshot = JSON.stringify({ skills: nextSkills, problems: nextProblems })
          if (snapshot !== snapshotRef.current) {
            snapshotRef.current = snapshot
            setSkills(nextSkills)
            setProblems(nextProblems)
          }
          setRootPath(data.root || '')
          setLoadError('')
          lastLoadedRef.current = Date.now()
        } catch (e) {
          if (seq === loadSeq.current) setLoadError(e?.message || '加载技能失败')
        } finally {
          if (seq === loadSeq.current) setLoading(false)
        }
      }, [])

      useEffect(() => {
        // 在按钮挂载时就预热一次，点开下拉时直接有列表，不必等网络。
        loadSkills(true)
      }, [loadSkills])

      useEffect(() => {
        if (view === 'pop' || view === 'manage') {
          // 刚预热过就不重复请求，避免每次打开都闪一下网络状态。
          if (Date.now() - lastLoadedRef.current > 5000) loadSkills(true)
        }
      }, [view, loadSkills])

      const openDropdown = useCallback(() => {
        setActionError('')
        setFlash('')
        setView(current => current === 'pop' ? null : current === null ? 'pop' : current)
      }, [])

      const openManage = useCallback(() => {
        setActionError('')
        setFlash('')
        setView('manage')
      }, [])

      const openImport = useCallback(from => {
        setActionError('')
        setImportFrom(from || null)
        setView('import')
      }, [])

      const closeImport = useCallback(() => {
        setView(importFrom === 'manage' ? 'manage' : null)
        setImportFrom(null)
      }, [importFrom])

      const handlePicked = useCallback(name => {
        const ok = insertChip(sessionId, inputActions, name)
        if (ok) {
          setActionError('')
          setView(null)
        } else {
          setActionError('插入技能失败，请点一下输入框后再重试')
        }
      }, [sessionId, inputActions])

      const handlePin = useCallback(async (name, pinned) => {
        await request('/pin', { method: 'POST', body: { name, pinned } })
        setSkills(prev => prev.map(skill => skill.name === name ? { ...skill, pinned } : skill))
      }, [])

      const handleToggle = useCallback(async (name, enabled) => {
        await request('/toggle', { method: 'POST', body: { name, enabled } })
        await loadSkills(true)
      }, [loadSkills])

      const handleDelete = useCallback(async name => {
        await request('/delete', { method: 'POST', body: { name } })
        await loadSkills(true)
      }, [loadSkills])

      const handleImported = useCallback(data => {
        const installed = data?.installed?.[0]
        const action = installed?.updated ? '更新' : '导入'
        setFlash(installed?.name ? `已${action}技能「${installed.name}」` : '技能已导入')
        setImportFrom(null)
        setView('manage')
        loadSkills(true)
      }, [loadSkills])

      const closeDropdown = useCallback(() => {
        setView(null)
        setActionError('')
        setTimeout(() => { try { btnRef.current?.focus({ preventScroll: true }) } catch { /* ignore */ } }, 0)
      }, [])

      return h(React.Fragment, null,
        h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
        h('button', {
          ref: btnRef,
          type: 'button',
          className: 'dsh-sk-toggle',
          'aria-haspopup': 'dialog',
          'aria-expanded': view === 'pop',
          'aria-label': '技能',
          title: '技能：搜索、插入和管理自定义技能',
          onPointerDown: event => {
            if (event.pointerType === 'mouse' && event.button !== 0) return
            event.preventDefault()
            pointerToggled.current = true
            openDropdown()
            setTimeout(() => { pointerToggled.current = false }, 400)
          },
          onClick: () => {
            if (pointerToggled.current) { pointerToggled.current = false; return }
            openDropdown()
          },
        }, h(IconSkill, { size: 14 }), h('span', null, '技能')),
        view === 'pop'
          ? ReactDOM.createPortal(h(SkillsDropdown, {
            anchorRef: btnRef,
            skills,
            loading,
            error: loadError,
            actionError,
            onRetry: () => loadSkills(),
            onClose: closeDropdown,
            onPick: handlePicked,
            onPin: handlePin,
            onOpenImport: () => openImport('pop'),
            onOpenManage: openManage,
          }), document.body)
          : null,
        view === 'import'
          ? ReactDOM.createPortal(h(ImportModal, { onClose: closeImport, onImported: handleImported, sessionId }), document.body)
          : null,
        view === 'manage'
          ? ReactDOM.createPortal(h(MySkillsModal, {
            skills,
            problems,
            loading,
            error: loadError,
            flash,
            rootPath,
            onRetry: () => loadSkills(),
            onClose: () => { setView(null); setFlash('') },
            onImport: () => openImport('manage'),
            onToggle: handleToggle,
            onDelete: handleDelete,
          }), document.body)
          : null)
    }

    return {
      inject: ['slots'],
      apply (ctx) {
        if (typeof ctx.inject === 'function') {
          ctx.inject(['sessions', 'inputTriggers'], (scope) => {
            if (scope.sessions) {
              scope.effect(() => {
                sessionsApi = scope.sessions
                return () => { sessionsApi = null }
              }, 'dsh-skills-engine: sessions')
            }
            const triggers = scope.inputTriggers
            if (!triggers || typeof triggers.registerSource !== 'function') return
            scope.effect(() => {
              let dispose
              try {
                dispose = triggers.registerSource({
                  trigger: '/',
                  name: CHIP_SOURCE,
                  order: 1000,
                  showGroupTitle: false,
                  candidates: async () => [],
                  onPick: () => undefined,
                  codec: {
                    clipboardText: ref => '/' + ref,
                    serialize: async ref => ' /' + ref + ' ',
                  },
                })
                chipReady = true
              } catch (e) {
                console.error('[dsh-skills-engine] chip source registration failed', e)
                chipReady = false
                return () => {}
              }
              return () => {
                chipReady = false
                try { dispose() } catch { /* ignore */ }
              }
            }, 'dsh-skills-engine: chip codec')
          })
        }

        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'skills-engine',
          order: 130,
        }, SkillsButton))
      },
    }
  },
})