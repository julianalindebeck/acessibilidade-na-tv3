import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Search, Settings, UserRound, ChevronRight, ChevronLeft } from "lucide-react";

import { useRemoteNavigation } from "../hooks/useRemoteNavigation";

const apps = [
  { name: "NETFLIX", image: "/home/netflix.png" },
  { name: "HBO Max", image: "/home/hbomax.png" },
  { name: "YouTube", image: "/home/youtube.png" },
  { name: "Disney+", image: "/home/disney.png" },
  { name: "Globoplay", image: "/home/globoplay.png" },
];

const exploreCards = [
  { name: "HBO Max", image: "/home/hbomax.png" },
  { name: "Conteúdo HBO", image: "/home/hbo1.png" },
  { name: "Conteúdo HBO", image: "/home/hbo2.png" },
  { name: "Conteúdo HBO", image: "/home/hbo3.png" },
  { name: "Conteúdo HBO", image: "/home/hbo4.png" },
  { name: "Conteúdo HBO", image: "/home/hbo5.png" },
];

const disneyCards = [
  { name: "Disney+", image: "/home/disney.png" },
  { name: "Conteúdo Disney+", image: "/home/disney1.png" },
  { name: "Conteúdo Disney+", image: "/home/disney2.png" },
  { name: "Conteúdo Disney+", image: "/home/disney3.png" },
  { name: "Conteúdo Disney+", image: "/home/disney4.png" },
  { name: "Conteúdo Disney+", image: "/home/disney5.png" },
];

function useCarouselCues(carouselRef) {
  const [hasMore, setHasMore] = useState(false);
  const [hasPrevious, setHasPrevious] = useState(false);

  useEffect(() => {
    const carousel = carouselRef.current;
    if (!carousel) return undefined;

    function updateCues() {
      setHasMore(
        carousel.scrollLeft + carousel.clientWidth < carousel.scrollWidth - 1
      );
      setHasPrevious(carousel.scrollLeft > 1);
    }

    updateCues();
    carousel.addEventListener("scroll", updateCues);
    window.addEventListener("resize", updateCues);

    return () => {
      carousel.removeEventListener("scroll", updateCues);
      window.removeEventListener("resize", updateCues);
    };
  }, [carouselRef]);

  return { hasMore, hasPrevious };
}

function CarouselControls({
  carouselRef,
  hasMore,
  hasPrevious,
  label,
  className,
  alwaysShowNext = false,
}) {
  function scroll(direction) {
    const carousel = carouselRef.current;
    carousel?.scrollBy({
      left: carousel.clientWidth * 0.8 * direction,
      behavior: "smooth",
    });
  }

  return (
    <>
      {hasPrevious && (
        <button
          type="button"
          className={`${className} ${className}-previous`}
          onClick={() => scroll(-1)}
          aria-label={`Ver ${label} anteriores`}
        >
          <ChevronLeft size={27} />
        </button>
      )}
      {(hasMore || (alwaysShowNext && !hasPrevious)) && (
        <button
          type="button"
          className={`${className} ${className}-next`}
          onClick={() => scroll(1)}
          aria-label={`Ver mais ${label}`}
        >
          <ChevronRight size={27} />
        </button>
      )}
    </>
  );
}

export default function Home() {
  const navigate = useNavigate();
  const [notice, setNotice] = useState("");
  const [activeHeroSlide, setActiveHeroSlide] = useState(0);
  const appsRef = useRef(null);
  const exploreRef = useRef(null);
  const disneyRef = useRef(null);
  useRemoteNavigation();

  const appCues = useCarouselCues(appsRef);
  const exploreCues = useCarouselCues(exploreRef);
  const disneyCues = useCarouselCues(disneyRef);

  return (
    <main className="launcher-screen">
      <aside className="home-sidebar" aria-label="Atalhos">
        <button
          type="button"
          className="home-sidebar-profile"
          aria-label="Perfil"
          title="Perfil"
          onClick={() => setNotice("Perfil em desenvolvimento.")}
        >
          <span className="home-sidebar-profile-icon">
            <UserRound size={23} strokeWidth={2.5} />
          </span>
        </button>
        <button
          type="button"
          aria-label="Pesquisar"
          title="Pesquisar"
          onClick={() => setNotice("Pesquisa em desenvolvimento.")}
        >
          <Search size={30} />
        </button>
        <button
          type="button"
          className="home-sidebar-settings"
          aria-label="Ferramentas"
          title="Ferramentas"
          onClick={() => setNotice("Ferramentas em desenvolvimento.")}
        >
          <Settings size={30} strokeWidth={2.8} />
        </button>
      </aside>

      <section className="home-hero" aria-label="Destaque: Dark">
        <div className="home-hero-indicators" aria-label="Destaques">
          {[0, 1, 2].map((slide) => (
            <button
              key={slide}
              type="button"
              className={activeHeroSlide === slide ? "active" : ""}
              aria-label={`Selecionar destaque ${slide + 1}`}
              aria-pressed={activeHeroSlide === slide}
              onClick={() => {
                if (slide === 0) {
                  setActiveHeroSlide(slide);
                  return;
                }

                setNotice("Este destaque ainda está em desenvolvimento.");
              }}
            />
          ))}
        </div>
        <div className="home-hero-copy">
          <img
            className="home-netflix-logo"
            src="/home/netflix_logo.png"
            alt="Netflix"
          />
          <img className="home-dark-logo" src="/home/dark_logo.png" alt="Dark" />
          <button
            type="button"
            className="home-hero-button"
            onClick={() => navigate("/tv3")}
          >
            Assista agora
          </button>
        </div>
      </section>

      <div className="home-content">
        <section className="home-apps-section" aria-label="Aplicativos">
          <div className="home-app-group home-continue-group">
            <h1 className="home-section-title">Continue assistindo</h1>
            <button
              type="button"
              className="app-card"
              aria-label="TV 3+"
              onClick={() => navigate("/tv3")}
            >
              <img className="app-image" src="/home/tv3mais.png" alt="TV 3+" />
            </button>
          </div>

          <div className="home-app-group home-other-apps-group">
            <h2 className="home-section-title">Outros aplicativos</h2>
            <div className="app-carousel home-carousel">
              <div className="app-grid" ref={appsRef}>
                {apps.map((app) => (
                  <button
                    key={app.name}
                    type="button"
                    className="app-card"
                    aria-label={app.name}
                    onClick={() =>
                      setNotice(`${app.name}: aplicativo em desenvolvimento.`)
                    }
                  >
                    <img className="app-image" src={app.image} alt="" />
                  </button>
                ))}
              </div>
              <CarouselControls
                carouselRef={appsRef}
                hasMore={appCues.hasMore}
                hasPrevious={appCues.hasPrevious}
                label="aplicativos"
                className="app-scroll-cue"
                alwaysShowNext
              />
            </div>
          </div>
        </section>

        <section className="home-explore-section">
          <h2 className="home-section-title">Explore outros conteúdos</h2>
          <div className="home-carousel">
            <div className="home-explore-grid" ref={exploreRef}>
              {exploreCards.map((card, index) => (
                <button
                  type="button"
                  key={card.image}
                  className="home-explore-card"
                  aria-label={card.name}
                  onClick={() => setNotice("Conteúdo em desenvolvimento.")}
                >
                  <img
                    className="app-image"
                    src={card.image}
                    alt={index === 0 ? card.name : ""}
                  />
                </button>
              ))}
            </div>
            <CarouselControls
              carouselRef={exploreRef}
              hasMore={exploreCues.hasMore}
              hasPrevious={exploreCues.hasPrevious}
              label="conteúdos"
              className="app-scroll-cue"
              alwaysShowNext
            />
          </div>
        </section>

        <section className="home-explore-section" aria-label="Conteúdos Disney+">
          <div className="home-carousel">
            <div className="home-explore-grid" ref={disneyRef}>
              {disneyCards.map((card, index) => (
                <button
                  type="button"
                  key={card.image}
                  className="home-explore-card"
                  aria-label={card.name}
                  onClick={() => setNotice("Conteúdo em desenvolvimento.")}
                >
                  <img
                    className="app-image"
                    src={card.image}
                    alt={index === 0 ? card.name : ""}
                  />
                </button>
              ))}
            </div>
            <CarouselControls
              carouselRef={disneyRef}
              hasMore={disneyCues.hasMore}
              hasPrevious={disneyCues.hasPrevious}
              label="conteúdos Disney+"
              className="app-scroll-cue"
              alwaysShowNext
            />
          </div>
        </section>
      </div>

      {notice && (
        <div className="notice" role="status">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice("")}>
            Fechar
          </button>
        </div>
      )}
    </main>
  );
}
