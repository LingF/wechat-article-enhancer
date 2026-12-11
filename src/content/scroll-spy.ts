/**
 * 滚动高亮：优先 IntersectionObserver（性能好），不可用时退化为 rAF 节流的滚动计算。
 * 只读取元素位置，不写官方 DOM。
 */

import type { TocEntry } from './toc';

export interface ScrollSpy {
  start(): void;
  stop(): void;
}

export function createScrollSpy(entries: TocEntry[], onChange: (index: number) => void): ScrollSpy {
  let activeIndex = -1;
  let observer: IntersectionObserver | null = null;
  let rafId = 0;
  let listening = false;

  const emit = (index: number) => {
    if (index === activeIndex) return;
    activeIndex = index;
    onChange(index);
  };

  const computeByPosition = () => {
    if (entries.length === 0) return;
    const anchor = window.innerHeight * 0.25;
    let best = 0;
    for (let i = 0; i < entries.length; i += 1) {
      const top = entries[i].element.getBoundingClientRect().top;
      if (top <= anchor) best = i;
    }
    emit(best);
  };

  const onScroll = () => {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      computeByPosition();
    });
  };

  const startFallback = () => {
    if (listening) return;
    listening = true;
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    computeByPosition();
  };

  const stopFallback = () => {
    if (!listening) return;
    listening = false;
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onScroll);
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  };

  const start = () => {
    if (typeof IntersectionObserver === 'undefined') {
      startFallback();
      return;
    }
    const visible = new Map<Element, number>();
    observer = new IntersectionObserver(
      (records) => {
        for (const record of records) {
          const index = entries.findIndex((entry) => entry.element === record.target);
          if (index < 0) continue;
          if (record.isIntersecting) visible.set(record.target, index);
          else visible.delete(record.target);
        }
        if (visible.size > 0) {
          const nearest = Math.min(...visible.values());
          emit(nearest);
        }
      },
      { rootMargin: '-10% 0px -70% 0px', threshold: [0, 1] },
    );
    for (const entry of entries) observer.observe(entry.element);
    computeByPosition();
  };

  const stop = () => {
    observer?.disconnect();
    observer = null;
    stopFallback();
  };

  return { start, stop };
}

/** 点击目录跳转：用元素引用定位，不依赖页面锚点。 */
export function scrollToEntry(element: HTMLElement): void {
  element.scrollIntoView({ behavior: 'smooth', block: 'start' });
}