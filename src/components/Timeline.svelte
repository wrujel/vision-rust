<script lang="ts">
  import { MediaQuery } from "svelte/reactivity";
  import { nameOf, titleOf } from "../lib/names";
  import { describe, wayAcross } from "../lib/patterns";
  import type { Session } from "../lib/session.svelte";
  import {
    paintMarks,
    paintPaper,
    paintThreads,
    paintWhole,
    threadNear,
    timeAt,
    xAt,
    type Chart,
    type KindRow,
    type PatternRow,
  } from "../lib/threads";
  import { clock, ticks } from "../lib/time";
  import { follow, type View } from "../lib/view";
  import Kinds from "./Kinds.svelte";

  let { session }: { session: Session } = $props();

  /** Rows grow into free room, so that threads are easier to tell apart. */
  const KIND_HEIGHT = { least: 44, most: 88 };
  /** Height of the times above the rows and the words below them. */
  const AROUND = 104;
  const STRIP_HEIGHT = 12;
  const narrow = new MediaQuery("max-width: 760px");
  /** Where everything fits the window, the timeline scrolls by itself. See App.svelte. */
  const fits = new MediaQuery("(min-width: 901px) and (min-height: 560px)");
  const dark = new MediaQuery("prefers-color-scheme: dark");
  /** On a phone the name, the count and the buttons each need their own line. */
  const patternHeight = $derived(narrow.current ? 84 : 46);
  /** More rows than this hide behind a button, so a busy street does not push everything away. */
  const FEW = 5;

  let canvas: HTMLCanvasElement;
  let strip = $state<HTMLCanvasElement>();
  let hand: HTMLElement;
  let width = $state(0);
  /** Height of the part of the page that the timeline has for itself. */
  let room = $state(0);
  let showAll = $state(false);
  let view = $state.raw<View>({ from: 0, to: 60 });
  let raised = $state.raw<{ id: number; label: number; x: number; y: number; time: number } | null>(null);

  /** What the viewer typed or marked comes first, also before any of it was found. */
  const kinds = $derived([
    ...new Set([...session.ownNames.keys(), ...session.report.kinds.filter((label) => session.isWanted(label))]),
  ]);
  const isShort = $derived(!fits.current && !showAll);
  const shownKinds = $derived(isShort ? kinds.slice(0, Math.max(FEW, session.ownNames.size)) : kinds);

  /** A camera has no end: the chart then grows with it. */
  const isOpen = $derived(!(Number.isFinite(session.duration) && session.duration > 0));
  const end = $derived(isOpen ? Math.max(60, session.report.covered.at(-1)?.[1] ?? 0) : session.duration);
  /** Whether the chart shows one part of a long video. Then a strip above it stands for the whole. */
  const isPart = $derived(!isOpen && view.to - view.from < end - 0.01);
  const place = (time: number) => xAt(time, { width, view });
  /** A time too close to the right edge would stick out of the page. */
  const times = $derived(
    ticks(view.from, view.to, Math.max(2, width / 90)).filter(
      (time) => width - place(time) > 7 * clock(time).length + 6,
    ),
  );
  // The core only hands out what the chart shows. It is asked again whenever the report changes.
  const threads = $derived.by(() => {
    void session.report;
    return session.threads(view.from, view.to);
  });
  /** Whether some seconds went by without anything that the detector knows. */
  const hasSeenNothing = $derived(session.report.covered.some(([from, to]) => to - from > 4));
  const now = $derived.by(() => {
    void session.report;
    return Math.round(session.now);
  });

  const patternRows = $derived<PatternRow[]>(
    session.patterns.map((pattern, i) => ({
      y0: i * patternHeight,
      height: patternHeight,
      pattern: pattern.id,
      falls: pattern.kind === "crosses" ? wayAcross(pattern.from, pattern.to, 1, session.aspect).falls : null,
    })),
  );
  const patternsHeight = $derived(patternRows.length * patternHeight);
  const kindHeight = $derived.by(() => {
    const free = fits.current ? Math.floor((room - AROUND - patternsHeight) / Math.max(1, shownKinds.length)) : 0;
    return Math.min(KIND_HEIGHT.most, Math.max(KIND_HEIGHT.least, free));
  });
  const height = $derived(patternsHeight + shownKinds.length * kindHeight);

  const inkName = (label: number) => `--ink-${(session.inkOf(label) % 8) + 1}`;

  function kindRows(css: CSSStyleDeclaration): KindRow[] {
    return shownKinds.map((label, i) => ({
      y0: patternsHeight + i * kindHeight,
      height: kindHeight,
      label,
      ink: css.getPropertyValue(inkName(label)).trim(),
    }));
  }

  /** Clears a canvas and makes it as sharp as the screen. */
  function chartOn(target: HTMLCanvasElement, chartHeight: number, shown: View, css: CSSStyleDeclaration): Chart {
    // The colours come from the style sheet, which Svelte cannot see change.
    void dark.current;
    const context = target.getContext("2d")!;
    const scale = devicePixelRatio;
    target.width = Math.round(width * scale);
    target.height = Math.round(chartHeight * scale);
    context.setTransform(scale, 0, 0, scale, 0, 0);
    const colour = (name: string) => css.getPropertyValue(name).trim();
    const colours = { page: colour("--page"), sheet: colour("--sheet"), rule: colour("--rule"), ink: colour("--ink") };
    return { context, width, height: chartHeight, view: shown, colours };
  }

  $effect(() => {
    if (width === 0 || height === 0) return;
    session.usage.time(() => {
      const css = getComputedStyle(canvas);
      const chart = chartOn(canvas, height, view, css);
      const rows = kindRows(css);
      paintPaper(chart, [...patternRows, ...rows], session.report.covered);
      paintThreads(chart, rows, threads, raised?.id ?? null);
      paintMarks(chart, patternRows, session.happened(view.from, view.to, width));
    });
  });

  $effect(() => {
    if (!strip || width === 0) return;
    const chart = chartOn(strip, STRIP_HEIGHT, { from: 0, to: end }, getComputedStyle(strip));
    paintWhole(chart, view, session.report.covered, session.happened(0, end, width / 2));
  });

  // The hand moves with every picture, so it goes around Svelte.
  $effect(() => {
    let request = 0;
    let shownAt = -1;
    const move = () => {
      request = requestAnimationFrame(move);
      const time = session.now;
      const next = follow(view, time, end, width, isOpen);
      if (next !== view) view = next;
      const x = Math.round(Math.min(width, xAt(time, { width, view: next })) * 4) / 4;
      if (x === shownAt) return;
      shownAt = x;
      hand.style.transform = `translateX(${x}px)`;
    };
    request = requestAnimationFrame(move);
    return () => cancelAnimationFrame(request);
  });

  function point(event: PointerEvent) {
    const { left, top } = canvas.getBoundingClientRect();
    const [x, y] = [event.clientX - left, event.clientY - top];
    const thread = threadNear(x, y, { width, view }, kindRows(getComputedStyle(canvas)), threads);
    raised = thread && { id: thread.id, label: thread.label, x, y, time: timeAt(x, width, view) };
  }

  function go(event: MouseEvent) {
    const { left } = canvas.getBoundingClientRect();
    session.seek(timeAt(event.clientX - left, width, view));
  }
</script>

<section aria-label="Timeline">
  <div class="room" bind:clientHeight={room}></div>
  <div class="head">
    <Kinds {session} />
    <div class={["times", { part: isPart }]}>
      {#if isPart}
        <canvas class="strip" bind:this={strip} style:height="{STRIP_HEIGHT}px" aria-hidden="true"></canvas>
      {/if}
      {#each times as time (time)}
        <span style:left="{place(time)}px">{clock(time)}</span>
      {/each}
      <!-- It always stands for the whole video. -->
      <input
        type="range"
        min="0"
        max={end}
        step="1"
        value={now}
        aria-label="Position in the video"
        aria-valuetext={clock(now)}
        disabled={isOpen}
        oninput={(event) => session.seek(event.currentTarget.valueAsNumber)}
      />
    </div>
  </div>

  {#if height === 0}
    <p class="empty">
      {#if hasSeenNothing}
        Nothing here that the detector knows yet. It knows 80 kinds of everyday things, but no houses or trees, for
        example. To find something else, type a word under “Look for something else”.
      {:else}
        Everything found in the video appears here, one row for each kind of thing.
      {/if}
    </p>
  {/if}

  <div class="body" hidden={height === 0}>
    <ul class="names">
      {#each session.patterns as pattern (pattern.id)}
        {const count = $derived(session.report.counts.find((one) => one.pattern === pattern.id))}
        <li class={["pattern", { selected: pattern.id === session.selected }]} style:height="{patternHeight}px">
          <strong>{describe(pattern, session.ownNames)}</strong>
          <span class="line">
            {#if pattern.kind === "crosses"}
              <span class="count">
                {count?.there ?? 0}
                {wayAcross(pattern.from, pattern.to, 1, session.aspect).words}, {count?.back ?? 0}
                {wayAcross(pattern.from, pattern.to, -1, session.aspect).words}
              </span>
            {:else}
              <span class="count">{count?.there ?? 0} {count?.there === 1 ? "time" : "times"}</span>
            {/if}
            {#if pattern.kind === "crosses" || ("area" in pattern && pattern.area.length > 0)}
              <button
                type="button"
                class="word"
                aria-pressed={pattern.id === session.selected}
                onclick={() => (session.selected = session.selected === pattern.id ? null : pattern.id)}
              >
                {session.selected === pattern.id ? "Done" : "Move"}
              </button>
            {/if}
            <button type="button" class="word" onclick={() => session.removePattern(pattern.id)}>Remove</button>
          </span>
        </li>
      {/each}
      {#each shownKinds as label (label)}
        <li class="kind" style:height="{kindHeight}px">
          <span class="swatch" style:background="var({inkName(label)})"></span>
          <span class="name">{nameOf(label, 2, session.ownNames)}</span>
        </li>
      {/each}
    </ul>
    <div class="chart" bind:clientWidth={width} style:height="{height}px">
      <!-- The slider above and the list of events do the same for the keyboard. -->
      <canvas
        bind:this={canvas}
        aria-hidden="true"
        onpointermove={point}
        onpointerleave={() => (raised = null)}
        onclick={go}
      ></canvas>
      <div class="hand" bind:this={hand}></div>
      {#if raised}
        <div class={["tip", { left: raised.x > width - 160 }]} style:left="{raised.x}px" style:top="{raised.y}px">
          {titleOf(raised.label, raised.id, session.ownNames)}, {clock(raised.time)}
        </div>
      {/if}
    </div>
  </div>

  {#if kinds.length > FEW && !fits.current}
    <button type="button" class="word more" onclick={() => (showAll = !showAll)}>
      {showAll ? "Show fewer kinds" : `Show all ${kinds.length} kinds`}
    </button>
  {/if}
  {#if shownKinds.length > 0}
    <p class="legend">
      Each thread is one thing. It runs from the left edge of the picture, at the top of its row, to the right edge, at
      the bottom. Click anywhere to go to that moment.
      {#if isPart}The strip on top is the whole video.{/if}
      A part watched twice is counted once;
      <button type="button" class="word" onclick={() => session.startOver()}>count this video again</button> to start from
      nothing.
    </p>
  {/if}
</section>

<style>
  section {
    border-top: 1.5px solid var(--ink);
  }

  /* Only there to be measured: as high as what is visible of the scrolling part around it. */
  .room {
    position: absolute;
    top: 0;
    height: 100%;
    visibility: hidden;
  }

  .head,
  .body {
    display: grid;
    grid-template-columns: var(--name-column) minmax(0, 1fr);
  }

  .body[hidden] {
    display: none;
  }

  /* Stays in sight while the rows scroll. */
  .head {
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--page);
  }

  .times {
    position: relative;
    min-height: 2.25rem;
    border-bottom: 1px solid var(--rule);
  }

  .strip {
    position: absolute;
    inset: 0 auto auto 0;
    width: 100%;
  }

  .times span {
    position: absolute;
    bottom: 0.3rem;
    padding-left: 0.3rem;
    font-size: 0.8125rem;
    color: var(--soft);
  }

  .times input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }

  /* The times below the strip belong to the chart, not to the whole video. */
  .part input {
    height: 1rem;
  }

  .times:has(input:focus-visible) {
    outline: 3px solid var(--ink-1);
    outline-offset: -1px;
  }

  .names li {
    display: flex;
    border-bottom: 1px solid var(--rule);
    padding-right: 0.75rem;
  }

  .pattern {
    flex-direction: column;
    justify-content: center;
    line-height: 1.25;
  }

  .pattern.selected {
    background: var(--sheet);
  }

  .pattern strong {
    font-weight: 650;
    font-stretch: 92%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .line {
    display: flex;
    gap: 0.625rem;
    font-size: 0.8125rem;
  }

  .count {
    margin-right: auto;
  }

  .kind {
    align-items: center;
    gap: 0.625rem;
  }

  .swatch {
    width: 1.375rem;
    height: 3px;
    border-radius: 2px;
    rotate: -18deg;
  }

  .name {
    font-weight: 600;
    font-stretch: 92%;
  }

  .chart {
    position: relative;
    overflow: hidden;
  }

  .chart canvas {
    display: block;
    width: 100%;
    height: 100%;
    cursor: pointer;
  }

  .hand {
    position: absolute;
    inset: 0 auto 0 -1px;
    width: 2px;
    background: var(--ink);
    pointer-events: none;
  }

  .tip {
    position: absolute;
    translate: 0.75rem -1.9rem;
    padding: 0.125rem 0.5rem;
    border-radius: var(--corner);
    background: var(--ink);
    color: var(--sheet);
    font-size: 0.8125rem;
    white-space: nowrap;
    pointer-events: none;
  }

  .tip.left {
    translate: calc(-100% - 0.75rem) -1.9rem;
  }

  .empty,
  .legend,
  .more {
    margin-top: 0.625rem;
    font-size: 0.8125rem;
    color: var(--soft);
  }

  .legend {
    max-width: 46rem;
  }

  @media (max-width: 760px) {
    section {
      --name-column: 8.5rem;
    }

    .pattern strong {
      font-size: 0.8125rem;
      white-space: normal;
    }

    .line {
      flex-wrap: wrap;
      gap: 0 0.625rem;
    }

    .count {
      flex-basis: 100%;
    }
  }
</style>
