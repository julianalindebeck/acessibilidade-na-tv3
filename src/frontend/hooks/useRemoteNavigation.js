import { useEffect } from "react";

/**
 * Navegação por controle remoto: as setas movem o foco pelo elemento mais próximo na direção
 * apontada, em qualquer tela, sem exigir marcação específica. Tab/Shift+Tab seguem a ordem natural
 * do DOM e Enter/Espaço continuam acionando o elemento focado pelo próprio navegador.
 *
 * `onIdleKey` recebe a ação ("up", "down", "left", "right" ou "select") quando não há controle
 * focado — é o que permite ao player usar as setas para avançar o vídeo e mudar o volume, e o
 * Enter para dar play/pause. Devolver `true` consome a tecla.
 */

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

const TEXT_ENTRY_SELECTOR = "input, textarea, select, [role='textbox']";

const DIRECTIONS = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

function isVisible(element) {
  if (element.hidden || element.getAttribute("aria-hidden") === "true") return false;
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false;
  const style = window.getComputedStyle(element);
  return style.visibility !== "hidden" && style.display !== "none";
}

function center(rect) {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/**
 * Candidato na direção: precisa estar à frente no eixo escolhido. A pontuação soma a distância ao
 * quadrado com o desalinhamento no outro eixo, então um vizinho alinhado ganha de um mais perto
 * porém torto — que é como se espera que um controle remoto se comporte.
 */
function pickCandidate(origin, elements, direction) {
  const from = center(origin);
  let best = null;
  let bestScore = Infinity;

  for (const element of elements) {
    const rect = element.getBoundingClientRect();
    const to = center(rect);
    const dx = to.x - from.x;
    const dy = to.y - from.y;

    const forward =
      direction === "right" ? dx : direction === "left" ? -dx : direction === "down" ? dy : -dy;
    if (forward <= 1) continue;

    const drift = direction === "left" || direction === "right" ? Math.abs(dy) : Math.abs(dx);
    const overlaps =
      direction === "left" || direction === "right"
        ? rect.bottom > origin.top && rect.top < origin.bottom
        : rect.right > origin.left && rect.left < origin.right;

    const score = forward * forward + drift * drift * (overlaps ? 0.25 : 4);
    if (score < bestScore) {
      bestScore = score;
      best = element;
    }
  }

  return best;
}

export function useRemoteNavigation(onIdleKey) {
  useEffect(() => {
    function handleKeyDown(event) {
      const direction = DIRECTIONS[event.key];
      const isSelect = event.key === "Enter" || event.key === " ";
      if (
        (!direction && !isSelect) ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.defaultPrevented
      ) {
        return;
      }

      const target = event.target;
      // Campos de texto e grupos com navegação própria (estrelas, menus) tratam as setas sozinhos.
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest(TEXT_ENTRY_SELECTOR) ||
          target.closest("[role='radiogroup'], [role='slider']"))
      ) {
        return;
      }

      const active = document.activeElement;
      const focusedControl =
        active instanceof HTMLElement && active !== document.body && active.matches(FOCUSABLE_SELECTOR)
          ? active
          : null;

      if (!focusedControl) {
        // Sem controle focado, as teclas vão para o player (avançar/voltar, volume, play/pause).
        if (onIdleKey?.(direction || "select", event)) event.preventDefault();
        return;
      }

      // Com um controle focado, Enter/Espaço são do próprio navegador.
      if (isSelect) return;

      // Dentro de um diálogo modal, a navegação não escapa para o resto da tela.
      const scope = focusedControl.closest("[role='dialog']") || document;
      const candidates = [...scope.querySelectorAll(FOCUSABLE_SELECTOR)].filter(
        (element) => element !== focusedControl && isVisible(element)
      );

      const next = pickCandidate(focusedControl.getBoundingClientRect(), candidates, direction);
      if (!next) return;

      event.preventDefault();
      next.focus({ preventScroll: true });
      next.scrollIntoView({ block: "nearest", inline: "nearest" });
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onIdleKey]);
}
