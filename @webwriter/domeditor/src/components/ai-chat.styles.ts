import {css} from "lit"

export const aiChatStyles = css`
    .ai-chat-panel [hidden] {display: none !important}

    .ai-prompt-input {
      box-sizing: border-box;
      flex: 1 1 auto;
      width: 100%;
      min-width: 0;
      height: 100%;
      min-height: 0;
      padding: 2px 23px 2px 1.7rem;
      border: 0;
      outline: 0;
      color: #2f3742;
      background: transparent;
      font: inherit;
      font-size: 0.75rem;
      line-height: 16px;
      overflow: hidden;
      resize: none;
      transition: var(--ww-ui-transition,
        border-color 220ms ease,
        border-radius 220ms ease);
    }

    .ai-prompt-input::placeholder {
      color: #7d8998;
    }

    .ai-prompt-submit {
      box-sizing: border-box;
      display: grid;
      position: absolute;
      z-index: 2;
      place-items: center;
      width: 18px;
      height: 18px;
      padding: 3px;
      border: 0;
      border-radius: 50%;
      color: #ffffff;
      background: #3977c7;
      cursor: pointer;
      transition: var(--ww-ui-transition, background-color 120ms ease, color 120ms ease);
    }

    .ai-prompt-submit {
      right: 2px;
      bottom: 1px;
    }

    .ai-prompt-submit:hover {
      background: #1e4f87;
    }

    .ai-prompt-submit:focus-visible {
      outline: 2px solid #3977c7;
      outline-offset: 2px;
    }

    .ai-prompt-submit:disabled {
      color: #7d8998;
      background: #e0e5eb;
      cursor: default;
    }

    .ai-prompt-submit svg {
      display: block;
      width: 100%;
      height: 100%;
    }

    .ai-chat-panel {
      --ai-chat-header-height: 1.875rem;
      box-sizing: border-box;
      display: block;
      position: absolute;
      z-index: 10;
      top: 8px;
      right: 7rem;
      width: min(600px, calc(100vw - 1rem));
      min-width: 24px;
      max-width: 600px;
      height: min(32rem, calc(100vh - 1rem));
      max-height: var(--ribbon-compact-bar-height);
      overflow: hidden;
      border: 1px solid #c8d2df;
      border-radius: 1rem;
      color: #2f3742;
      background: #ffffff;
      box-shadow: 0 0 0 rgb(0 0 0 / 0%);
      container-type: inline-size;
      transition: var(--ww-ui-transition, border-color 120ms ease);
    }

    .ai-chat-panel:hover,
    .ai-chat-panel:focus-within {
      border-color: #3977c7;
    }

    .ai-chat-panel:focus-within {
      box-shadow: 0 0 0 1px #3977c7;
    }

    .ai-chat-panel[hidden] {
      display: none;
    }

    .ai-chat-panel:not([data-open]) {anchor-name: --ai-reply-bar;}
    .ai-bar-status {position: absolute; left: 1.7rem; right: 23px; top: 50%; transform: translateY(-50%); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #64748b; font-size: .75rem; pointer-events: none;}
    .ai-composer-surface[data-thinking] .ai-prompt-input::placeholder {color: transparent;}

    .ai-bar-reply {
      box-sizing: border-box;
      position: fixed;
      inset: auto;
      top: 44px;
      right: clamp(.5rem, calc(100vw - min(600px, calc(100vw - 1rem)) - .5rem), 7rem);
      width: min(600px, calc(100vw - 1rem));
      max-width: calc(100vw - 1rem);
      margin: 0;
      padding: 0;
      border: 1px solid #c8d2df;
      border-radius: .65rem;
      background: white;
      color: #2f3742;
      box-shadow: 0 .45rem 1rem rgb(0 0 0 / 18%);
      overflow: visible;
      font: .76rem/1.35 system-ui, sans-serif;
    }
    .ai-bar-reply::before, .ai-bar-reply::after {content: ""; position: absolute; width: 0; height: 0; pointer-events: none;}
    .ai-bar-reply::before {top: -14px; left: 4px; border-left: 9px solid transparent; border-right: 9px solid transparent; border-bottom: 14px solid #c8d2df;}
    .ai-bar-reply::after {top: -12px; left: 5px; border-left: 8px solid transparent; border-right: 8px solid transparent; border-bottom: 13px solid white;}
    .ai-bar-reply-content {box-sizing: border-box; max-height: min(24rem, calc(100dvh - 60px)); padding: .65rem 2rem .65rem .75rem; white-space: pre-wrap; overflow-wrap: anywhere; overflow: auto;}
    .ai-bar-reply-close {position: absolute; z-index: 1; top: .3rem; right: .3rem; display: grid; place-items: center; width: 1.3rem; height: 1.3rem; padding: 0; border: 0; border-radius: 50%; background: rgb(242 242 242 / 80%); color: #526b86; font: inherit; cursor: pointer;}
    .ai-bar-reply-close:focus-visible {outline: 2px solid #3977c7;}
    @supports (top: anchor(bottom)) {
      .ai-bar-reply {
        --ai-reply-width: clamp(min(18rem, calc(100vw - 1rem)), anchor-size(width), min(600px, calc(100vw - 1rem)));
        position-anchor: --ai-reply-bar;
        left: clamp(.5rem, anchor(left), calc(100vw - var(--ai-reply-width) - .5rem));
        right: auto;
        top: calc(anchor(bottom) + 12px);
        width: var(--ai-reply-width);
      }
      .ai-bar-reply::before, .ai-bar-reply::after {position: fixed; position-anchor: --ai-reply-bar; top: calc(anchor(bottom) - 2px); left: calc(anchor(left) + 4px);}
      .ai-bar-reply::after {top: anchor(bottom); left: calc(anchor(left) + 5px);}
    }

    @container (max-width: 124px) {
      .ai-chat-panel:not([data-open]) .ai-chat-composer {
        visibility: hidden;
        opacity: 0;
        pointer-events: none;
      }
    }

    @supports (top: anchor(top)) {
      .ai-chat-panel {
        position-anchor: --ai-bar-slot;
        top: calc(anchor(top) + 8px);
        right: anchor(right);
        left: auto;
        width: anchor-size(width);
      }

    }

    .ai-chat-brand-button {
      box-sizing: border-box;
      display: grid;
      position: absolute;
      z-index: 3;
      top: 1px;
      left: 2px;
      place-items: center;
      width: 20px;
      height: 20px;
      padding: 2px;
      border: 0;
      border-radius: 50%;
      color: #3977c7;
      background: transparent;
      cursor: pointer;
      transition: none;
    }

    .ai-chat-brand-button:hover {
      color: #1e4f87;
      background: #e8eef5;
    }

    .ai-chat-brand-button:focus-visible {
      outline: 2px solid #3977c7;
      outline-offset: 1px;
    }

    .ai-chat-brand-icon,
    .ai-chat-brand-icon svg {
      display: block;
      width: 100%;
      height: 100%;
    }

    .ai-chat-panel[data-open] .ai-chat-brand-button {
      top: 0.1875rem;
      left: 0.35rem;
      width: 1.5rem;
      height: 1.5rem;
      padding: 0.25rem;
      border: 0;
      border-radius: 50%;
      background: transparent;
    }

    .ai-chat-header {
      box-sizing: border-box;
      display: flex;
      position: absolute;
      top: 0;
      right: 0;
      left: 0;
      height: var(--ai-chat-header-height);
      min-width: 0;
      padding-inline-start: 2.2rem;
      border-block-end: 1px solid #c8d2df;
      opacity: 0;
      pointer-events: none;
      transform: translateY(-0.5rem);
      transition: var(--ww-ui-transition, opacity 150ms ease, transform 220ms ease);
    }

    .ai-chat-panel[data-open] .ai-chat-header {
      opacity: 1;
      pointer-events: auto;
      transform: translateY(0);
    }

    .ai-chat-search {
      position: relative;
      flex: 1 1 0;
      min-inline-size: 0;
    }

    .ai-chat-search input {
      box-sizing: border-box;
      display: block;
      inline-size: 100%;
      block-size: 100%;
      min-inline-size: 0;
      padding-block: 0;
      padding-inline: 1.5rem 0.4rem;
      border: 0;
      border-radius: 0;
      background: transparent;
      color: #2f3742;
      font: inherit;
      font-size: 0.72rem;
    }

    .ai-chat-header :is(input, button):focus-visible {
      outline: 2px solid #3977c7;
      outline-offset: -2px;
    }

    .ai-chat-search-icon {
      position: absolute;
      inset-inline-start: 0.4rem;
      inset-block-start: 50%;
      transform: translateY(-50%);
      color: #526b86;
      pointer-events: none;
    }

    .ai-chat-search-icon svg {
      display: block;
      width: 0.8rem;
      height: 0.8rem;
    }

    .ai-chat-header-button {
      box-sizing: border-box;
      display: flex;
      flex: 0 0 var(--ai-chat-header-height);
      align-items: center;
      justify-content: center;
      min-inline-size: 24px;
      padding: 0;
      border: 0;
      border-radius: 0;
      color: #526b86;
      background: transparent;
      font: inherit;
      font-size: 0.68rem;
      font-weight: 600;
      cursor: pointer;
    }

    .ai-chat-header-button:hover:not(:disabled) {
      color: #1e4f87;
    }

    .ai-chat-header-button:disabled {
      color: #96a4b4;
      cursor: default;
    }

    .ai-chat-reset-icon,
    .ai-chat-reset-icon svg,
    .ai-chat-settings-icon,
    .ai-chat-settings-icon svg {
      display: block;
      width: 0.9rem;
      height: 0.9rem;
    }

    .ai-chat-messages {
      display: flex;
      flex-direction: column;
      position: absolute;
      top: var(--ai-chat-header-height);
      right: 0;
      bottom: 7rem;
      left: 0;
      gap: 0.75rem;
      min-height: 0;
      overflow: auto;
      padding: 1rem;
      scrollbar-width: thin;
      background: #ffffff;
      opacity: 0;
      pointer-events: none;
      transition: var(--ww-ui-transition, opacity 140ms ease 40ms);
    }

    .ai-chat-panel[data-open] .ai-chat-messages {
      opacity: 1;
      pointer-events: auto;
    }

    .ai-chat-empty {
      display: grid;
      flex: 1 1 auto;
      place-items: center;
      min-height: 8rem;
      color: #7d8998;
      font-size: 0.75rem;
      text-align: center;
    }

    .ai-chat-empty p {
      max-width: 22rem;
      margin: 0 0 0.6rem;
    }

    .ai-chat-empty:has(.ai-prompt-chips) {
      align-content: center;
      gap: 0;
    }

    .ai-prompt-chips {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 0.35rem;
    }

    .ai-chat-messages > .ai-prompt-chips,
    #ai-stock-prompts .ai-prompt-chips {
      justify-content: flex-start;
    }

    .ai-prompt-chip {
      box-sizing: border-box;
      max-width: 100%;
      overflow-wrap: anywhere;
      padding: 0.25rem 0.6rem;
      border: 1px solid #bdd5ef;
      border-radius: 999px;
      color: #163f70;
      background: #ffffff;
      font: inherit;
      font-size: 0.72rem;
      line-height: 1.3;
      text-align: start;
      cursor: pointer;
    }

    .ai-prompt-chip:hover {
      background: #eaf3fd;
    }

    .ai-prompt-chip:focus-visible {
      outline: 2px solid #3977c7;
      outline-offset: 1px;
    }

    .ai-prompt-chips[data-kind="next"] .ai-prompt-chip {
      border-style: dashed;
    }

    .ai-composer-prompts[aria-expanded="true"] {
      color: #1e4f87;
      background: #e8eef5;
    }

    .ai-chat-message {
      box-sizing: border-box;
      max-width: 85%;
      padding: 0.55rem 0.7rem;
      border: 1px solid #d8dee6;
      border-radius: 0.65rem;
      color: #2f3742;
      background: #f5f7fa;
      font-size: 0.76rem;
      line-height: 1.35;
      white-space: normal;
      overflow-wrap: anywhere;
    }

    .ai-chat-message-content {white-space: pre-wrap;}
    .ai-chat-message-content, .ai-bar-reply-content {hyphens: auto;}

    .ai-chat-message[data-role="user"] {
      align-self: flex-end;
      color: #163f70;
      border-color: #bdd5ef;
      background: #eaf3fd;
      border-bottom-right-radius: 0.2rem;
    }

    .ai-chat-message[data-role="assistant"] {
      align-self: flex-start;
      border-bottom-left-radius: 0.2rem;
    }

    .ai-chat-message[data-role="event"] {
      align-self: stretch;
      max-width: none;
      color: #4c1d95;
      border-color: #c4b5fd;
      background: #faf5ff;
    }

    .ai-chat-message-role {
      display: block;
      margin-bottom: 0.25rem;
      color: #667085;
      font-size: 0.58rem;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }

    .ai-plan-progress {
      display: block;
      width: 100%;
      height: 0.5rem;
      accent-color: #6d42a0;
    }

    .ai-plan-todos {
      margin: 0.45rem 0 0;
      padding-inline-start: 1.15rem;
    }

    .ai-plan-todos li + li {
      margin-top: 0.3rem;
    }

    .ai-plan-todos li[aria-current="step"] {
      font-weight: 600;
    }

    .ai-plan-todos small {
      display: block;
      color: #667085;
      font-size: 0.62rem;
    }

    .ai-message-attachments {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem;
      margin-top: 0.45rem;
    }

    .ai-message-attachment {
      max-width: 12rem;
      overflow: hidden;
      padding: 0.15rem 0.35rem;
      border-radius: 999px;
      color: #526b86;
      background: rgb(255 255 255 / 68%);
      font-size: 0.62rem;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .ai-chat-error,
    .ai-edit-approval {
      align-self: stretch;
      padding: 0.65rem 0.75rem;
      border: 1px solid #fecaca;
      border-radius: 0.55rem;
      color: #991b1b;
      background: #fef2f2;
      font-size: 0.72rem;
      line-height: 1.4;
    }

    .ai-edit-approval {
      border-color: #facc15;
      color: #713f12;
      background: #fefce8;
    }

    .ai-edit-approval strong,
    .ai-edit-approval span {
      display: block;
    }

    .ai-edit-preview {
      margin: 0.5rem 0;
    }

    .ai-edit-preview summary {
      cursor: pointer;
      font-weight: 600;
    }

    .ai-edit-preview pre {
      max-height: 10rem;
      overflow: auto;
      margin: 0.4rem 0 0;
      padding: 0.5rem;
      border-radius: 0.35rem;
      color: #334155;
      background: #ffffff;
      font: 0.65rem/1.4 ui-monospace, SFMono-Regular, Consolas, monospace;
      white-space: pre-wrap;
    }

    .ai-edit-actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: .25rem;
      margin-top: .4rem;
    }

    .ai-edit-action {
      display: inline-flex;
      flex: 0 0 auto;
      align-items: center;
      justify-content: center;
      gap: .2rem;
      min-height: 1.4rem;
      padding: .15rem .3rem;
      border: 1px solid #d6a80d;
      border-radius: 0.35rem;
      color: #713f12;
      background: #ffffff;
      font: inherit;
      font-size: .65rem;
      line-height: 1.2;
      white-space: nowrap;
      font-weight: 600;
      cursor: pointer;
    }

    .ai-edit-action:is([data-kind="approve"], [data-kind="send"]) {
      border-color: #2563eb;
      color: #ffffff;
      background: #2563eb;
    }

    .ai-edit-action:is([data-kind="undo"], [data-kind="redo"]) {
      border-color: #7c3aed;
      color: #ffffff;
      background: #7c3aed;
    }

    .ai-edit-action svg {
      flex: 0 0 .75rem;
      width: .75rem;
      height: .75rem;
    }

    .ai-edit-action-icon {display: inline-flex}

    .ai-edit-action:disabled {
      opacity: 0.55;
      cursor: default;
    }

    .ai-toolbox-review:has([data-kind="revise"]) {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      width: 100%;
    }

    .ai-feedback {
      display: grid;
      gap: .35rem;
      width: 100%;
      min-width: 0;
      color: #23364f;
      font-size: .75rem;
    }

    .ai-feedback label {font-weight: 600}
    .ai-feedback .ai-edit-actions {margin: 0}
    .ai-feedback .ai-edit-action {min-height: 1.65rem; padding-inline: .55rem; font-size: .72rem}
    .ai-feedback-input {
      box-sizing: border-box;
      width: 100%;
      min-width: 0;
      min-height: 3.4rem;
      max-height: 10rem;
      resize: vertical;
      border: 1px solid #aebdd0;
      border-radius: .4rem;
      padding: .4rem .5rem;
      background: #fff;
      color: inherit;
      font: inherit;
      line-height: 1.4;
    }
    .ai-feedback-input:focus,
    .ai-edit-action:focus-visible {outline: 2px solid #3977c7; outline-offset: 1px}

    .ai-chat-working {
      align-self: flex-start;
      color: #64748b;
      font-size: 0.68rem;
    }
    .ai-chat-working [title] {cursor: help;}
    .ai-install-progress {
      display: flex;
      align-items: center;
      gap: .5rem;
      align-self: stretch;
    }
    .ai-install-progress span { flex: 1 1 auto; min-width: 0; }
    .ai-edit-note {
      flex: 1 1 100%;
      color: #64748b;
      font-size: 0.68rem;
      text-align: end;
    }

    .ai-prompt-review-actions {
      box-sizing: border-box;
      display: flex;
      position: absolute;
      z-index: 2;
      right: 2px;
      bottom: 1px;
      gap: 2px;
      height: 18px;
    }

    .ai-prompt-review-action {
      box-sizing: border-box;
      display: grid;
      place-items: center;
      width: 18px;
      height: 18px;
      padding: 2px;
      border: 0;
      border-radius: 50%;
      color: #6b21a8;
      background: transparent;
      cursor: pointer;
    }

    .ai-prompt-review-action[data-kind="approve"] {
      color: #ffffff;
      background: #7c3aed;
    }

    .ai-prompt-review-action:hover,
    .ai-prompt-review-action:focus-visible {
      background: #ede9fe;
      outline: none;
    }

    .ai-prompt-review-action[data-kind="approve"]:hover,
    .ai-prompt-review-action[data-kind="approve"]:focus-visible {
      background: #6d28d9;
    }

    .ai-prompt-review-action:disabled {
      opacity: 0.5;
      cursor: default;
    }

    .ai-prompt-review-action svg {
      width: 100%;
      height: 100%;
    }

    .ai-composer-surface[data-review-pending] .ai-prompt-input {
      padding-right: 82px;
      color: #6b21a8;
      background: #faf5ff;
    }

    .ai-chat-composer {
      box-sizing: border-box;
      display: flex;
      position: absolute;
      right: 0;
      bottom: 0;
      left: 0;
      align-items: center;
      height: 22px;
      padding: 0;
      border-top: 0 solid transparent;
      background: #ffffff;
      visibility: visible;
      opacity: 1;
      transition: var(--ww-ui-transition,
        border-color 220ms ease,
        background-color 220ms ease,
        visibility 120ms ease,
        opacity 120ms ease);
    }

    .ai-chat-panel[data-open] .ai-chat-composer {
      align-items: stretch;
      height: 7rem;
      padding: 0.65rem;
      border-top-width: 1px;
      border-top-color: #d8dee6;
      background: #f7f9fb;
    }

    .ai-composer-surface {
      box-sizing: border-box;
      display: flex;
      flex: 1 1 auto;
      position: relative;
      min-width: 0;
      height: 100%;
      overflow: hidden;
      border: 1px solid transparent;
      border-radius: 0.5rem;
      background: transparent;
      transition: var(--ww-ui-transition, border-color 220ms ease, background-color 220ms ease);
    }

    .ai-chat-panel[data-open] .ai-composer-surface {
      flex-direction: column;
      border: 1px solid #c8d2df;
      background: #ffffff;
    }

    .ai-chat-panel[data-open] .ai-composer-surface:focus-within {
      border-color: #3977c7;
      box-shadow: 0 0 0 1px #3977c7;
    }

    .ai-chat-panel[data-open] .ai-prompt-input {
      flex: 1 1 0;
      height: auto;
      padding: 0.55rem 0.65rem;
      line-height: 1.35;
      overflow: auto;
    }

    .ai-chat-panel[data-open] .ai-composer-surface[data-has-attachments] .ai-prompt-input {
      padding-top: 2.15rem;
    }

    .ai-chat-panel[data-open] .ai-prompt-submit {
      right: 0.35rem;
      bottom: 0.35rem;
      width: 18px;
      height: 18px;
      padding: 3px;
    }

    .ai-composer-toolbar {
      box-sizing: border-box;
      display: flex;
      position: absolute;
      right: 0;
      bottom: 0;
      left: 0;
      align-items: center;
      gap: 0.2rem;
      height: 1.9rem;
      min-width: 0;
      padding: 0.2rem 1.9rem 0.25rem 0.35rem;
      background: rgb(255 255 255 / 50%);
      opacity: 0;
      pointer-events: none;
      transform: translateY(0.25rem);
      transition: var(--ww-ui-transition, opacity 140ms ease 40ms, transform 220ms ease);
    }

    .ai-chat-panel[data-open] .ai-composer-toolbar {
      position: static;
      flex: 0 0 1.9rem;
    }

    .ai-pending-attachments {
      display: flex;
      position: absolute;
      top: 0.25rem;
      right: 0.3rem;
      left: 0.3rem;
      gap: 0.25rem;
      min-width: 0;
      overflow-x: auto;
      scrollbar-width: thin;
      z-index: 1;
    }

    .ai-pending-attachment {
      display: flex;
      flex: 0 0 auto;
      align-items: center;
      max-width: 11rem;
      height: 1.45rem;
      padding: 0 0.15rem 0 0.4rem;
      border: 1px solid #cbd5e1;
      border-radius: 999px;
      color: #475569;
      background: #f8fafc;
      font-size: 0.62rem;
    }

    .ai-pending-attachment-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .ai-attachment-remove {
      display: grid;
      flex: 0 0 1.1rem;
      place-items: center;
      width: 1.1rem;
      height: 1.1rem;
      margin-left: 0.15rem;
      padding: 0;
      border: 0;
      border-radius: 50%;
      color: #64748b;
      background: transparent;
      font: inherit;
      cursor: pointer;
    }

    .ai-attachment-remove:hover,
    .ai-attachment-remove:focus-visible {
      color: #0f172a;
      background: #e2e8f0;
      outline: none;
    }

    .ai-attachment-input {
      display: none;
    }

    .ai-chat-panel[data-open] .ai-composer-toolbar {
      opacity: 1;
      pointer-events: auto;
      transform: translateY(0);
    }

    .ai-composer-attachment {
      box-sizing: border-box;
      display: grid;
      flex: 0 0 1.45rem;
      place-items: center;
      width: 1.45rem;
      height: 1.45rem;
      padding: 0.25rem;
      border: 0;
      border-radius: 0.3rem;
      color: #526b86;
      background: transparent;
      cursor: pointer;
    }

    .ai-composer-attachment:hover {
      color: #1e4f87;
      background: #e8eef5;
    }

    .ai-composer-auto-mode[aria-pressed="true"] {
      color: #fff;
      background: #2563eb;
    }

    .ai-composer-attachment:focus-visible {
      outline: 2px solid #3977c7;
      outline-offset: 0;
    }

    .ai-composer-attachment:disabled,
    .ai-model-trigger:disabled {
      opacity: 0.5;
      cursor: default;
    }

    .ai-composer-attachment-icon,
    .ai-composer-attachment-icon svg {
      display: block;
      width: 100%;
      height: 100%;
    }

    .ai-model-control {
      flex: 0 1 auto;
      min-width: 0;
      max-width: 12rem;
      margin-inline-start: auto;
    }

    .ai-model-trigger {
      box-sizing: border-box;
      display: flex;
      align-items: center;
      gap: 0.4rem;
      min-width: 0;
      max-width: 100%;
      height: 1.45rem;
      padding: 0 0.4rem 0 0.3rem;
      border: 0;
      border-radius: 0.3rem;
      color: #526b86;
      background: transparent;
      font: inherit;
      font-size: 0.72rem;
      cursor: pointer;
    }

    .ai-model-trigger:not(:disabled):hover,
    .ai-model-trigger[aria-expanded="true"] {
      color: #1e4f87;
      background: #e8eef5;
    }

    .ai-model-trigger:focus-visible {
      outline: 2px solid #3977c7;
      outline-offset: 0;
    }

    .ai-model-trigger::after {
      box-sizing: border-box;
      flex: none;
      width: 0.35rem;
      height: 0.35rem;
      border-right: 1.5px solid currentColor;
      border-bottom: 1.5px solid currentColor;
      content: "";
      transform: translateY(-25%) rotate(45deg);
    }

    .ai-composer-model-label {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .ai-model-menu {
      width: min(15rem, calc(100vw - 1rem));
      max-width: calc(100vw - 1rem);
      margin: 0;
      --ribbon-menu-max-height: min(19rem, calc(100dvh - 2rem));
      --ribbon-submenu-width: 9rem;
    }

    @supports (position-area: block-start) {
      .ai-model-menu {
        inset: auto;
        margin-block: 4px;
        position-area: block-start span-inline-start;
        position-try-fallbacks: flip-block, flip-inline, flip-block flip-inline;
      }
    }

    .ai-stop-icon {
      display: block;
      width: 0.55rem;
      height: 0.55rem;
      border-radius: 0.08rem;
      background: currentColor;
    }

    @media (max-width: 28rem) {
      .ribbon-top {
        gap: 0;
      }

      .ai-composer-toolbar {
        gap: 0.1rem;
      }
    }

`
