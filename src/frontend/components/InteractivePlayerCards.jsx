import { useCallback, useEffect, useRef, useState } from "react";
import { Star } from "lucide-react";

import {
  accessibilityFeedbackQuestions,
  accessibilityResourceLabels,
  interactiveCardTiming,
} from "../data/interactiveCards";
import { saveMockInteractiveCardFeedback } from "../services/mockInteractiveCardFeedback";

const THANK_YOU_DELAY_MS = 1500;

export default function InteractivePlayerCards({
  contentId,
  videoRef,
  activeResource,
  activation,
  onExplore,
}) {
  const [card, setCard] = useState(null);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [commentOpen, setCommentOpen] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState("");
  const [timerPaused, setTimerPaused] = useState(false);
  const cardRef = useRef(null);
  const sectionRef = useRef(null);
  const activeResourceRef = useRef(activeResource);
  const activationTimerRef = useRef(null);
  const dismissalTimerRef = useRef(null);
  const thankYouTimerRef = useRef(null);
  const remainingTimeRef = useRef(interactiveCardTiming.visibleDurationMs);
  const timerStartedAtRef = useRef(0);
  const pointerInsideRef = useRef(false);
  const focusInsideRef = useRef(false);
  const cardSequenceRef = useRef(0);

  useEffect(() => {
    cardRef.current = card;
    activeResourceRef.current = activeResource;
  }, [activeResource, card]);

  const closeCard = useCallback(() => {
    window.clearTimeout(thankYouTimerRef.current);
    thankYouTimerRef.current = null;
    setCard(null);
  }, []);

  const showCard = useCallback((type, resource) => {
    cardSequenceRef.current += 1;
    setRating(0);
    setComment("");
    setCommentOpen(false);
    setFeedbackMessage("");
    setTimerPaused(false);
    setCard({
      id: `${contentId}-${Date.now()}-${cardSequenceRef.current}`,
      type,
      resource,
    });
  }, [contentId]);

  useEffect(() => {
    function handleShortcut(event) {
      if (
        event.key !== "5" ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.repeat
      ) return;

      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest("input, textarea, select, [role='textbox']"))
      ) return;

      event.preventDefault();
      showCard("feedback", activeResourceRef.current);
    }

    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [showCard]);

  const pauseDismissalTimer = useCallback(() => {
    if (dismissalTimerRef.current !== null) {
      window.clearTimeout(dismissalTimerRef.current);
      dismissalTimerRef.current = null;
      remainingTimeRef.current = Math.max(
        0,
        remainingTimeRef.current - (Date.now() - timerStartedAtRef.current)
      );
    }
    setTimerPaused(true);
  }, []);

  const resumeDismissalTimer = useCallback(() => {
    if (
      !cardRef.current ||
      dismissalTimerRef.current !== null ||
      pointerInsideRef.current ||
      focusInsideRef.current
    ) {
      return;
    }

    setTimerPaused(false);
    timerStartedAtRef.current = Date.now();
    dismissalTimerRef.current = window.setTimeout(() => {
      dismissalTimerRef.current = null;
      setCard(null);
    }, remainingTimeRef.current);
  }, []);

  useEffect(() => {
    if (!card) return undefined;

    remainingTimeRef.current = interactiveCardTiming.visibleDurationMs;
    if (!pointerInsideRef.current && !focusInsideRef.current) {
      resumeDismissalTimer();
    }

    return () => {
      if (dismissalTimerRef.current !== null) {
        window.clearTimeout(dismissalTimerRef.current);
        dismissalTimerRef.current = null;
      }
    };
  }, [card, resumeDismissalTimer]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;

    function handleVideoEnded() {
      showCard("recommendation", activeResourceRef.current);
    }

    function handleVideoPlay() {
      if (cardRef.current?.type === "recommendation") {
        setCard(null);
      }
    }

    video.addEventListener("ended", handleVideoEnded);
    video.addEventListener("play", handleVideoPlay);

    return () => {
      video.removeEventListener("ended", handleVideoEnded);
      video.removeEventListener("play", handleVideoPlay);
    };
  }, [showCard, videoRef]);

  useEffect(() => {
    if (!activation) return undefined;

    if (activationTimerRef.current !== null) {
      window.clearTimeout(activationTimerRef.current);
    }

    activationTimerRef.current = window.setTimeout(() => {
      activationTimerRef.current = null;
      showCard("feedback", activation.resource);
    }, interactiveCardTiming.feedbackDelayMs);

    return () => {
      if (activationTimerRef.current !== null) {
        window.clearTimeout(activationTimerRef.current);
        activationTimerRef.current = null;
      }
    };
  }, [activation, showCard]);

  useEffect(() => () => {
    window.clearTimeout(activationTimerRef.current);
    window.clearTimeout(dismissalTimerRef.current);
    window.clearTimeout(thankYouTimerRef.current);
  }, []);

  // O card entra em foco para quem navega por controle remoto achá-lo sem procurar com Tab.
  useEffect(() => {
    if (card) sectionRef.current?.focus({ preventScroll: true });
  }, [card]);

  function persistFeedback(nextRating, nextComment) {
    if (!card || card.type !== "feedback") return false;

    try {
      saveMockInteractiveCardFeedback({
        id: card.id,
        contentId,
        resource: card.resource,
        rating: nextRating,
        comment: nextComment,
        submittedAt: new Date().toISOString(),
      });
      setFeedbackMessage("Obrigado pelo feedback!");
      return true;
    } catch {
      setFeedbackMessage("Não foi possível salvar o feedback neste navegador.");
      return false;
    }
  }

  function handleRatingChange(value) {
    setRating(value);
    const saved = persistFeedback(value, comment);
    // Fecha só depois do agradecimento aparecer: fechar na hora engolia a confirmação.
    if (saved && !commentOpen) {
      window.clearTimeout(thankYouTimerRef.current);
      thankYouTimerRef.current = window.setTimeout(closeCard, THANK_YOU_DELAY_MS);
    }
  }

  function handleRatingKeyDown(event) {
    const delta = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!delta) return;

    event.preventDefault();
    event.stopPropagation();
    const next = Math.min(5, Math.max(1, (rating || 0) + delta));
    setRating(next);
    event.currentTarget.querySelector(`[data-star="${next}"]`)?.focus();
  }

  function handleCommentSubmit(event) {
    event.preventDefault();
    if (!comment.trim()) return;
    if (persistFeedback(rating, comment.trim())) {
      setCommentOpen(false);
      window.clearTimeout(thankYouTimerRef.current);
      thankYouTimerRef.current = window.setTimeout(closeCard, THANK_YOU_DELAY_MS);
    }
  }

  function handleKeyDown(event) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    closeCard();
  }

  function handlePointerEnter() {
    pointerInsideRef.current = true;
    pauseDismissalTimer();
  }

  function handlePointerLeave() {
    pointerInsideRef.current = false;
    if (!focusInsideRef.current) resumeDismissalTimer();
  }

  function handleFocusCapture() {
    focusInsideRef.current = true;
    pauseDismissalTimer();
  }

  function handleBlurCapture(event) {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    focusInsideRef.current = false;
    if (!pointerInsideRef.current) resumeDismissalTimer();
  }

  if (!card) return null;

  const isRecommendation = card.type === "recommendation";
  const resourceLabel = accessibilityResourceLabels[card.resource];
  const recommendationTitle = resourceLabel
    ? `Continue assistindo com ${resourceLabel}!`
    : "Continue explorando a programação!";

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className="interactive-player-card-position"
      aria-label={isRecommendation ? "Sugestão de conteúdo" : "Avaliação de acessibilidade"}
      aria-live="polite"
      onKeyDown={handleKeyDown}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      onFocusCapture={handleFocusCapture}
      onBlurCapture={handleBlurCapture}
    >
      <div className={`interactive-player-card-shell${timerPaused ? " timer-paused" : ""}`}>
        <div
          className="interactive-card-countdown"
          style={{ "--card-duration": `${interactiveCardTiming.visibleDurationMs}ms` }}
          aria-hidden="true"
        />

        <div className="interactive-player-card">
          {isRecommendation ? (
            <>
              <h2>{recommendationTitle}</h2>
              <p>Explore outros conteúdos da emissora com recursos de acessibilidade.</p>
              <button
                type="button"
                className="interactive-card-explore"
                onClick={onExplore}
              >
                Explorar
              </button>
            </>
          ) : (
            <>
              <h2>{accessibilityFeedbackQuestions[card.resource] || "O que você achou deste recurso?"}</h2>
              <div
                className="interactive-card-rating"
                role="radiogroup"
                aria-label="Avalie de uma a cinco estrelas"
                onKeyDown={handleRatingKeyDown}
              >
                {[1, 2, 3, 4, 5].map((value) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    data-star={value}
                    className="interactive-card-star"
                    aria-label={`${value} ${value === 1 ? "estrela" : "estrelas"}`}
                    aria-checked={rating === value}
                    tabIndex={rating === value || (!rating && value === 1) ? 0 : -1}
                    onClick={() => handleRatingChange(value)}
                  >
                    <Star
                      size={28}
                      fill={rating >= value ? "currentColor" : "none"}
                    />
                  </button>
                ))}
              </div>

              {feedbackMessage && (
                <p className="interactive-card-feedback-message" role="status">
                  {feedbackMessage}
                </p>
              )}

              {!commentOpen ? (
                <button
                  type="button"
                  className="interactive-card-comment-trigger"
                  onClick={() => setCommentOpen(true)}
                >
                  Adicionar comentário
                </button>
              ) : (
                <form className="interactive-card-comment-form" onSubmit={handleCommentSubmit}>
                  <label htmlFor={`interactive-comment-${card.id}`}>Seu comentário</label>
                  <textarea
                    id={`interactive-comment-${card.id}`}
                    value={comment}
                    maxLength={500}
                    onChange={(event) => setComment(event.target.value)}
                    autoFocus
                  />
                  <div className="interactive-card-comment-actions">
                    <button type="submit" disabled={!comment.trim()}>
                      Enviar
                    </button>
                    <button type="button" onClick={() => setCommentOpen(false)}>
                      Cancelar
                    </button>
                  </div>
                </form>
              )}

              <p className="interactive-card-mock-note">
                Feedback de demonstração salvo somente neste navegador.
              </p>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
