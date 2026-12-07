import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, Input, Modal, Tag, Toast } from "@douyinfe/semi-ui";
import {
  IconArrowLeft,
  IconArrowRight,
  IconChevronRight,
  IconCopy,
  IconSearch,
} from "@douyinfe/semi-icons";
import { useTranslation } from "react-i18next";
import { socials } from "../../data/socials";
import { copyTextToClipboard } from "../utils/clipboard";
import { DOCS_CONTENT } from "../docs/docsContent";
import icon from "../../assets/icon_dark_64.png";

export default function DocsPage() {
  const { i18n } = useTranslation();
  const { topicId, subtopicId } = useParams();
  const navigate = useNavigate();

  const initialLang = i18n.language?.toLowerCase().startsWith("pt")
    ? "pt"
    : "en";
  const [lang, setLang] = useState(initialLang);
  const [query, setQuery] = useState("");
  const [lightboxImg, setLightboxImg] = useState(null);

  const topics = DOCS_CONTENT[lang];
  const isPt = lang === "pt";

  const activeTopicIndex = useMemo(
    () => (topicId ? topics.findIndex((t) => t.id === topicId) : -1),
    [topics, topicId],
  );
  const activeTopic = activeTopicIndex >= 0 ? topics[activeTopicIndex] : null;
  const activeSubtopic = useMemo(
    () =>
      activeTopic && subtopicId
        ? activeTopic.subtopics.find((s) => s.id === subtopicId) || null
        : null,
    [activeTopic, subtopicId],
  );

  const prevTopic = activeTopicIndex > 0 ? topics[activeTopicIndex - 1] : null;
  const nextTopic =
    activeTopicIndex >= 0 && activeTopicIndex < topics.length - 1
      ? topics[activeTopicIndex + 1]
      : null;

  const searchResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    const hits = [];
    topics.forEach((t) => {
      if (
        t.title.toLowerCase().includes(q) ||
        t.summary.toLowerCase().includes(q)
      ) {
        hits.push({
          kind: "topic",
          topicId: t.id,
          title: t.title,
          summary: t.summary,
          badge: t.badge,
          icon: t.icon,
          to: `/docs/${t.id}`,
        });
      }
      t.subtopics.forEach((s) => {
        const hay = [
          s.title,
          s.summary,
          ...(s.details || []),
          s.code || "",
          s.tip || "",
          ...(s.shortcuts || []).map(([k, v]) => `${k} ${v}`),
        ]
          .join(" ")
          .toLowerCase();
        if (hay.includes(q)) {
          hits.push({
            kind: "subtopic",
            topicId: t.id,
            subtopicId: s.id,
            title: s.title,
            parentTitle: t.title,
            summary: s.summary,
            badge: t.title,
            icon: t.icon,
            to: `/docs/${t.id}/${s.id}`,
          });
        }
      });
    });
    return hits;
  }, [topics, query]);

  useEffect(() => {
    if (activeSubtopic && activeTopic) {
      document.title = `${activeSubtopic.title} · ${activeTopic.title} | drawDB Platform`;
    } else if (activeTopic) {
      document.title = `${activeTopic.title} | drawDB Platform Docs`;
    } else {
      document.title = isPt
        ? "Documentação | drawDB Platform"
        : "Documentation | drawDB Platform";
    }
  }, [activeTopic, activeSubtopic, isPt]);

  useEffect(() => {
    if (subtopicId) {
      const el = document.getElementById(subtopicId);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [topicId, subtopicId]);

  const renderFigure = (src, caption) => (
    <figure
      className="rounded-xl overflow-hidden m-0 cursor-zoom-in transition-transform hover:scale-[1.005]"
      style={{
        border: "1px solid var(--semi-color-border)",
        backgroundColor: "var(--semi-color-bg-0)",
      }}
      onClick={() => setLightboxImg({ src, caption })}
    >
      <img
        src={src}
        alt={caption}
        loading="lazy"
        className="w-full h-auto block object-cover max-h-[420px]"
      />
      {caption && (
        <figcaption
          className="px-3.5 py-2 text-xs flex items-center justify-between gap-2"
          style={{
            borderTop: "1px solid var(--semi-color-border)",
            color: "var(--semi-color-text-2)",
          }}
        >
          <span>{caption}</span>
          <span className="shrink-0 opacity-75">
            <i className="fa-solid fa-magnifying-glass-plus mr-1" />
            {isPt ? "Ampliar" : "Zoom"}
          </span>
        </figcaption>
      )}
    </figure>
  );

  const renderSubtopicBlock = (sub, isFocused) => (
    <article
      key={sub.id}
      id={sub.id}
      className="scroll-mt-24 rounded-2xl p-6 space-y-4 transition-all"
      style={{
        backgroundColor: "var(--semi-color-bg-1)",
        border: isFocused
          ? "1.5px solid var(--semi-color-primary)"
          : "1px solid var(--semi-color-border)",
      }}
    >
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-lg font-bold m-0">{sub.title}</h2>
          <p
            className="text-sm mt-1 mb-0 leading-relaxed"
            style={{ color: "var(--semi-color-text-1)" }}
          >
            {sub.summary}
          </p>
        </div>
        {!isFocused && activeTopic && (
          <Link
            to={`/docs/${activeTopic.id}/${sub.id}`}
            className="text-xs font-medium no-underline flex items-center gap-1 shrink-0"
            style={{ color: "var(--semi-color-primary)" }}
          >
            <span>{isPt ? "Abrir página" : "Open page"}</span>
            <IconChevronRight size="small" />
          </Link>
        )}
      </div>

      {sub.details && (
        <ul className="space-y-2 ps-5 m-0 text-sm leading-relaxed">
          {sub.details.map((line, i) => (
            <li key={i} style={{ color: "var(--semi-color-text-1)" }}>
              {line}
            </li>
          ))}
        </ul>
      )}

      {sub.image && renderFigure(sub.image, sub.imageCaption)}

      {sub.code && (
        <div
          className="rounded-xl overflow-hidden"
          style={{
            border: "1px solid var(--semi-color-border)",
            backgroundColor: "var(--semi-color-bg-0)",
          }}
        >
          <div
            className="px-3.5 py-2 flex items-center justify-between text-xs font-semibold"
            style={{
              borderBottom: "1px solid var(--semi-color-border)",
              color: "var(--semi-color-text-1)",
            }}
          >
            <span>{sub.codeTitle}</span>
            <Button
              size="small"
              type="tertiary"
              icon={<IconCopy size="small" />}
              onClick={async () => {
                const ok = await copyTextToClipboard(sub.code);
                if (ok) Toast.success(isPt ? "Copiado!" : "Copied!");
              }}
            >
              {isPt ? "Copiar" : "Copy"}
            </Button>
          </div>
          <pre className="p-4 text-xs font-mono overflow-x-auto m-0">
            {sub.code}
          </pre>
        </div>
      )}

      {sub.shortcuts && (
        <div
          className="rounded-xl overflow-hidden"
          style={{ border: "1px solid var(--semi-color-border)" }}
        >
          <table className="w-full text-xs border-collapse">
            <tbody>
              {sub.shortcuts.map(([keys, desc], idx) => (
                <tr
                  key={keys}
                  style={{
                    backgroundColor:
                      idx % 2 === 0
                        ? "var(--semi-color-bg-0)"
                        : "var(--semi-color-bg-1)",
                    borderBottom:
                      idx < sub.shortcuts.length - 1
                        ? "1px solid var(--semi-color-border)"
                        : "none",
                  }}
                >
                  <td className="px-4 py-2.5 font-mono font-semibold whitespace-nowrap w-52">
                    <span
                      className="px-2 py-0.5 rounded"
                      style={{
                        backgroundColor: "var(--semi-color-fill-1)",
                        border: "1px solid var(--semi-color-border)",
                      }}
                    >
                      {keys}
                    </span>
                  </td>
                  <td
                    className="px-4 py-2.5"
                    style={{ color: "var(--semi-color-text-1)" }}
                  >
                    {desc}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {sub.tip && (
        <div
          className="rounded-xl px-4 py-3 text-xs leading-relaxed flex items-start gap-2.5"
          style={{
            backgroundColor: "var(--semi-color-primary-light-default)",
            border: "1px solid var(--semi-color-primary-light-active)",
            color: "var(--semi-color-text-0)",
          }}
        >
          <i
            className="fa-solid fa-lightbulb mt-0.5 shrink-0"
            style={{ color: "var(--semi-color-primary)" }}
          />
          <span>{sub.tip}</span>
        </div>
      )}
    </article>
  );

  return (
    <div
      className="min-h-screen flex flex-col"
      style={{
        backgroundColor: "var(--semi-color-bg-0)",
        color: "var(--semi-color-text-0)",
      }}
    >
      {/* Top Sticky Header */}
      <header
        className="sticky top-0 z-30 backdrop-blur-md px-6 py-3 flex items-center justify-between gap-4 flex-wrap"
        style={{
          backgroundColor: "var(--semi-color-bg-1)",
          borderBottom: "1px solid var(--semi-color-border)",
        }}
      >
        <div className="flex items-center gap-3">
          <Link to="/docs" className="flex items-center gap-2.5 no-underline">
            <img
              src={icon}
              alt="drawDB Platform"
              className="h-8 w-8 rounded-lg"
            />
            <span
              className="text-base font-bold tracking-tight"
              style={{ color: "var(--semi-color-text-0)" }}
            >
              drawDB Platform
            </span>
          </Link>
          <Tag color="blue" size="small">
            {isPt ? "Documentação" : "Docs"}
          </Tag>
        </div>

        <div className="flex-1 max-w-md min-w-[200px]">
          <Input
            prefix={<IconSearch />}
            value={query}
            onChange={setQuery}
            showClear
            size="small"
            placeholder={
              isPt
                ? "Buscar tópicos ou subtópicos (ex: Blast Radius, JOIN, PDF, MCP)..."
                : "Search topics or subtopics (e.g. Blast Radius, JOIN, PDF, MCP)..."
            }
          />
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="small"
            type="tertiary"
            onClick={() => setLang((l) => (l === "pt" ? "en" : "pt"))}
          >
            {isPt ? "EN" : "PT-BR"}
          </Button>
          <Link to="/dashboard">
            <Button size="small" type="secondary">
              Dashboard
            </Button>
          </Link>
          <a href={socials.github} target="_blank" rel="noreferrer">
            <Button size="small" type="tertiary">
              <i className="fa-brands fa-github mr-1.5" />
              GitHub
            </Button>
          </a>
          <a href={socials.issues} target="_blank" rel="noreferrer">
            <Button size="small" type="warning" theme="light">
              <i className="fa-solid fa-bug mr-1.5" />
              {isPt ? "Reportar Erro" : "Report Issue"}
            </Button>
          </a>
        </div>
      </header>

      {/* Main 3-Column Documentation Layout */}
      <div className="max-w-[1440px] w-full mx-auto flex-1 flex gap-6 px-6 py-7">
        {/* Left Navigation Aside (Topics + Nested Subtopics) */}
        <aside className="w-64 shrink-0 hidden md:block">
          <nav
            className="sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto pr-2 space-y-1.5"
            aria-label={isPt ? "Índice da documentação" : "Documentation index"}
          >
            <Link
              to="/docs"
              onClick={() => setQuery("")}
              className="px-3 py-2 rounded-lg text-sm flex items-center gap-2.5 no-underline transition-colors"
              style={{
                backgroundColor: !activeTopic
                  ? "var(--semi-color-primary-light-default)"
                  : "transparent",
                color: !activeTopic
                  ? "var(--semi-color-primary)"
                  : "var(--semi-color-text-1)",
                fontWeight: !activeTopic ? 600 : 500,
              }}
            >
              <i className="fa-solid fa-book-open w-4 text-center text-xs" />
              <span>{isPt ? "Início da Documentação" : "Docs Home"}</span>
            </Link>

            <div
              className="text-[11px] font-semibold uppercase tracking-wider px-3 pt-3 pb-1"
              style={{ color: "var(--semi-color-text-2)" }}
            >
              {isPt ? "Tópicos" : "Topics"}
            </div>

            {topics.map((t) => {
              const isTopicActive = activeTopic?.id === t.id;
              return (
                <div key={t.id} className="space-y-0.5">
                  <Link
                    to={`/docs/${t.id}`}
                    onClick={() => setQuery("")}
                    className="px-3 py-2 rounded-lg text-sm flex items-center gap-2.5 no-underline transition-colors"
                    style={{
                      backgroundColor:
                        isTopicActive && !activeSubtopic
                          ? "var(--semi-color-primary-light-default)"
                          : "transparent",
                      color: isTopicActive
                        ? "var(--semi-color-primary)"
                        : "var(--semi-color-text-1)",
                      fontWeight: isTopicActive ? 600 : 500,
                    }}
                  >
                    <i className={`${t.icon} w-4 text-center text-xs`} />
                    <span className="truncate">{t.title}</span>
                  </Link>

                  {/* Nested Subtopics */}
                  <div
                    className="ml-5 pl-2.5 space-y-0.5"
                    style={{
                      borderLeft: "1px solid var(--semi-color-border)",
                    }}
                  >
                    {t.subtopics.map((s) => {
                      const isSubActive =
                        isTopicActive && activeSubtopic?.id === s.id;
                      return (
                        <Link
                          key={s.id}
                          to={`/docs/${t.id}/${s.id}`}
                          onClick={() => setQuery("")}
                          className="block px-2.5 py-1.5 rounded-md text-xs no-underline truncate transition-colors"
                          style={{
                            backgroundColor: isSubActive
                              ? "var(--semi-color-primary-light-default)"
                              : "transparent",
                            color: isSubActive
                              ? "var(--semi-color-primary)"
                              : "var(--semi-color-text-2)",
                            fontWeight: isSubActive ? 600 : 400,
                          }}
                        >
                          {s.title}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </nav>
        </aside>

        {/* Center Main Content */}
        <main className="flex-1 min-w-0 pb-16">
          {searchResults ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h1 className="text-xl font-bold m-0">
                  {isPt ? "Resultados da busca" : "Search results"} (
                  {searchResults.length})
                </h1>
                <Button
                  size="small"
                  type="tertiary"
                  onClick={() => setQuery("")}
                >
                  {isPt ? "Limpar busca" : "Clear search"}
                </Button>
              </div>
              {searchResults.length === 0 ? (
                <div
                  className="rounded-xl p-10 text-center text-sm"
                  style={{
                    backgroundColor: "var(--semi-color-bg-1)",
                    border: "1px solid var(--semi-color-border)",
                    color: "var(--semi-color-text-2)",
                  }}
                >
                  {isPt
                    ? "Nenhum tópico ou subtópico encontrado."
                    : "No matching topics or subtopics found."}
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3">
                  {searchResults.map((hit) => (
                    <Link
                      key={hit.to}
                      to={hit.to}
                      onClick={() => setQuery("")}
                      className="rounded-xl p-4 no-underline transition-colors flex items-start justify-between gap-3"
                      style={{
                        backgroundColor: "var(--semi-color-bg-1)",
                        border: "1px solid var(--semi-color-border)",
                        color: "var(--semi-color-text-0)",
                      }}
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <i
                            className={`${hit.icon} text-xs`}
                            style={{ color: "var(--semi-color-primary)" }}
                          />
                          <span className="font-semibold text-sm">
                            {hit.title}
                          </span>
                          <Tag size="small" color="violet">
                            {hit.badge}
                          </Tag>
                        </div>
                        <p
                          className="text-xs m-0"
                          style={{ color: "var(--semi-color-text-2)" }}
                        >
                          {hit.summary}
                        </p>
                      </div>
                      <IconChevronRight
                        className="shrink-0 mt-1"
                        style={{ color: "var(--semi-color-text-2)" }}
                      />
                    </Link>
                  ))}
                </div>
              )}
            </div>
          ) : !activeTopic ? (
            /* Docs Home Hub — Click any Topic OR any Subtopic */
            <div className="space-y-8">
              <div
                className="rounded-2xl p-7 space-y-3"
                style={{
                  backgroundColor: "var(--semi-color-bg-1)",
                  border: "1px solid var(--semi-color-border)",
                }}
              >
                <Tag color="blue" size="small">
                  drawDB Platform · Self-Hosted
                </Tag>
                <h1 className="text-2xl font-extrabold m-0">
                  {isPt
                    ? "Documentação Oficial do drawDB Platform"
                    : "drawDB Platform Documentation"}
                </h1>
                <p
                  className="text-sm leading-relaxed m-0 max-w-2xl"
                  style={{ color: "var(--semi-color-text-1)" }}
                >
                  {isPt
                    ? "Escolha um tópico ou clique diretamente em qualquer subtópico abaixo para abrir guias detalhados com capturas de tela, fórmulas, exemplos SQL/ORM e atalhos."
                    : "Select any topic or click directly on a subtopic below to open detailed guides with screenshots, formulas, SQL/ORM examples, and shortcuts."}
                </p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {topics.map((t) => (
                  <div
                    key={t.id}
                    className="rounded-2xl p-5 flex flex-col justify-between gap-4 transition-all"
                    style={{
                      backgroundColor: "var(--semi-color-bg-1)",
                      border: "1px solid var(--semi-color-border)",
                    }}
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <Link
                          to={`/docs/${t.id}`}
                          className="flex items-center gap-3 no-underline group"
                          style={{ color: "var(--semi-color-text-0)" }}
                        >
                          <div
                            className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                            style={{
                              backgroundColor:
                                "var(--semi-color-primary-light-default)",
                              color: "var(--semi-color-primary)",
                            }}
                          >
                            <i className={t.icon} />
                          </div>
                          <div>
                            <h2 className="text-base font-bold m-0 group-hover:underline">
                              {t.title}
                            </h2>
                            <Tag color="violet" size="small" className="mt-1">
                              {t.badge}
                            </Tag>
                          </div>
                        </Link>
                      </div>

                      <p
                        className="text-xs leading-relaxed m-0"
                        style={{ color: "var(--semi-color-text-2)" }}
                      >
                        {t.summary}
                      </p>

                      {/* Clickable Subtopics inside each Topic Card */}
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {t.subtopics.map((s) => (
                          <Link
                            key={s.id}
                            to={`/docs/${t.id}/${s.id}`}
                            className="text-xs px-2.5 py-1 rounded-lg no-underline transition-colors inline-flex items-center gap-1"
                            style={{
                              backgroundColor: "var(--semi-color-bg-0)",
                              border: "1px solid var(--semi-color-border)",
                              color: "var(--semi-color-text-1)",
                            }}
                          >
                            <span>{s.title}</span>
                            <IconChevronRight size="extra-small" />
                          </Link>
                        ))}
                      </div>
                    </div>

                    <div className="pt-1">
                      <Button
                        size="small"
                        type="primary"
                        theme="light"
                        icon={<IconArrowRight size="small" />}
                        iconPosition="right"
                        onClick={() => navigate(`/docs/${t.id}`)}
                      >
                        {isPt ? "Explorar guia completo" : "Explore full guide"}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            /* Detailed Topic / Subtopic Page */
            <div className="space-y-6">
              {/* Breadcrumb */}
              <nav
                className="flex items-center gap-1.5 text-xs flex-wrap"
                style={{ color: "var(--semi-color-text-2)" }}
                aria-label="Breadcrumb"
              >
                <Link
                  to="/docs"
                  className="no-underline hover:underline"
                  style={{ color: "var(--semi-color-primary)" }}
                >
                  {isPt ? "Documentação" : "Docs"}
                </Link>
                <IconChevronRight size="extra-small" />
                <Link
                  to={`/docs/${activeTopic.id}`}
                  className="no-underline hover:underline"
                  style={{
                    color: activeSubtopic
                      ? "var(--semi-color-primary)"
                      : "var(--semi-color-text-0)",
                    fontWeight: activeSubtopic ? 500 : 600,
                  }}
                >
                  {activeTopic.title}
                </Link>
                {activeSubtopic && (
                  <>
                    <IconChevronRight size="extra-small" />
                    <span
                      className="font-semibold"
                      style={{ color: "var(--semi-color-text-0)" }}
                    >
                      {activeSubtopic.title}
                    </span>
                  </>
                )}
              </nav>

              {/* Topic Hero Header */}
              <div
                className="rounded-2xl p-6 space-y-4"
                style={{
                  backgroundColor: "var(--semi-color-bg-1)",
                  border: "1px solid var(--semi-color-border)",
                }}
              >
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-3">
                    <div
                      className="w-10 h-10 rounded-xl flex items-center justify-center"
                      style={{
                        backgroundColor:
                          "var(--semi-color-primary-light-default)",
                        color: "var(--semi-color-primary)",
                      }}
                    >
                      <i className={activeTopic.icon} />
                    </div>
                    <div>
                      <h1 className="text-2xl font-extrabold m-0">
                        {activeSubtopic
                          ? activeSubtopic.title
                          : activeTopic.title}
                      </h1>
                      <div className="mt-1 flex items-center gap-2">
                        <Tag color="violet" size="small">
                          {activeTopic.badge}
                        </Tag>
                        {activeSubtopic && (
                          <Link
                            to={`/docs/${activeTopic.id}`}
                            className="text-xs no-underline"
                            style={{ color: "var(--semi-color-primary)" }}
                          >
                            ←{" "}
                            {isPt
                              ? `Ver todos os subtópicos de ${activeTopic.title}`
                              : `View all subtopics in ${activeTopic.title}`}
                          </Link>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <p
                  className="text-sm leading-relaxed m-0"
                  style={{ color: "var(--semi-color-text-1)" }}
                >
                  {activeSubtopic
                    ? activeSubtopic.summary
                    : activeTopic.summary}
                </p>

                {!activeSubtopic &&
                  activeTopic.heroImage &&
                  renderFigure(activeTopic.heroImage, activeTopic.heroCaption)}
              </div>

              {/* Subtopic Detailed Articles */}
              <div className="space-y-5">
                {(activeSubtopic
                  ? [activeSubtopic]
                  : activeTopic.subtopics
                ).map((sub) =>
                  renderSubtopicBlock(sub, Boolean(activeSubtopic)),
                )}
              </div>

              {/* Other Subtopics in this Topic (when viewing a single subtopic) */}
              {activeSubtopic && activeTopic.subtopics.length > 1 && (
                <div
                  className="rounded-2xl p-5 space-y-3"
                  style={{
                    backgroundColor: "var(--semi-color-bg-1)",
                    border: "1px solid var(--semi-color-border)",
                  }}
                >
                  <div className="text-xs font-semibold uppercase tracking-wider opacity-70">
                    {isPt
                      ? `Outros subtópicos em ${activeTopic.title}`
                      : `More in ${activeTopic.title}`}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {activeTopic.subtopics
                      .filter((s) => s.id !== activeSubtopic.id)
                      .map((s) => (
                        <Link
                          key={s.id}
                          to={`/docs/${activeTopic.id}/${s.id}`}
                          className="rounded-xl p-3 no-underline flex items-center justify-between gap-2"
                          style={{
                            backgroundColor: "var(--semi-color-bg-0)",
                            border: "1px solid var(--semi-color-border)",
                            color: "var(--semi-color-text-0)",
                          }}
                        >
                          <span className="text-xs font-semibold truncate">
                            {s.title}
                          </span>
                          <IconChevronRight size="small" />
                        </Link>
                      ))}
                  </div>
                </div>
              )}

              {/* Previous / Next Topic Pagination */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4">
                {prevTopic ? (
                  <Link
                    to={`/docs/${prevTopic.id}`}
                    className="rounded-xl p-4 no-underline flex items-center gap-3"
                    style={{
                      backgroundColor: "var(--semi-color-bg-1)",
                      border: "1px solid var(--semi-color-border)",
                      color: "var(--semi-color-text-0)",
                    }}
                  >
                    <IconArrowLeft />
                    <div className="min-w-0">
                      <div
                        className="text-[11px]"
                        style={{ color: "var(--semi-color-text-2)" }}
                      >
                        {isPt ? "Anterior" : "Previous"}
                      </div>
                      <div className="text-sm font-semibold truncate">
                        {prevTopic.title}
                      </div>
                    </div>
                  </Link>
                ) : (
                  <div />
                )}

                {nextTopic && (
                  <Link
                    to={`/docs/${nextTopic.id}`}
                    className="rounded-xl p-4 no-underline flex items-center justify-end gap-3 text-right"
                    style={{
                      backgroundColor: "var(--semi-color-bg-1)",
                      border: "1px solid var(--semi-color-border)",
                      color: "var(--semi-color-text-0)",
                    }}
                  >
                    <div className="min-w-0">
                      <div
                        className="text-[11px]"
                        style={{ color: "var(--semi-color-text-2)" }}
                      >
                        {isPt ? "Próximo" : "Next"}
                      </div>
                      <div className="text-sm font-semibold truncate">
                        {nextTopic.title}
                      </div>
                    </div>
                    <IconArrowRight />
                  </Link>
                )}
              </div>
            </div>
          )}
        </main>

        {/* Right Sticky Table of Contents Aside ("On this page") */}
        {activeTopic && (
          <aside className="w-52 shrink-0 hidden xl:block">
            <div className="sticky top-20 space-y-2">
              <div
                className="text-[11px] font-semibold uppercase tracking-wider"
                style={{ color: "var(--semi-color-text-2)" }}
              >
                {isPt ? "Nesta seção" : "In this section"}
              </div>
              <div
                className="flex flex-col gap-1 pl-2.5"
                style={{ borderLeft: "1px solid var(--semi-color-border)" }}
              >
                {activeTopic.subtopics.map((s) => {
                  const isCurrent = activeSubtopic?.id === s.id;
                  return (
                    <Link
                      key={s.id}
                      to={`/docs/${activeTopic.id}/${s.id}`}
                      className="text-xs py-1 no-underline transition-colors"
                      style={{
                        color: isCurrent
                          ? "var(--semi-color-primary)"
                          : "var(--semi-color-text-2)",
                        fontWeight: isCurrent ? 600 : 400,
                      }}
                    >
                      {s.title}
                    </Link>
                  );
                })}
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* Image Lightbox Modal */}
      <Modal
        visible={Boolean(lightboxImg)}
        onCancel={() => setLightboxImg(null)}
        footer={null}
        width="88vw"
        style={{ maxWidth: 1120 }}
        title={lightboxImg?.caption || "Screenshot"}
      >
        {lightboxImg && (
          <img
            src={lightboxImg.src}
            alt={lightboxImg.caption}
            className="w-full h-auto rounded-lg"
          />
        )}
      </Modal>
    </div>
  );
}
