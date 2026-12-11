import { fireEvent, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChartCard } from "./ChartCard";
import { IncomeSpendChart } from "./IncomeSpendChart";
import { NetWorthChart } from "./NetWorthChart";
import { TaxStackChart } from "./TaxStackChart";
import { ChartCrosshair, ChartInteractionProvider, InteractiveChart, placeTooltip } from "./chartInteraction";
import { W, xScale } from "./svg";

type IncomePoint = { x: number; income: number; expenses: number; shortfall: number };
type SvgRect = { left: number; top: number; width: number; height: number };

const rect: SvgRect = { left: 37, top: 19, width: 1120, height: 480 };

function chartWith(child: ReactNode) {
  return (
    <ChartCard title="Test chart" ariaLabel="Test chart" help="Test help">
      {child}
    </ChartCard>
  );
}

function setRect(element: Element, box = rect) {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
    ...box,
    right: box.left + box.width,
    bottom: box.top + box.height,
    x: box.left,
    y: box.top,
    toJSON: () => ({}),
  } as DOMRect);
}

function pointer(
  svg: SVGSVGElement,
  type: "pointermove" | "pointerdown" | "pointerup" | "pointerout",
  pointerType: string,
  clientX: number,
) {
  // jsdom currently lacks PointerEvent. A bubbling Event with the relevant
  // PointerEvent fields exercises React's real pointer handlers without a
  // global polyfill that could mask unsupported event behavior.
  const event = new Event(type, { bubbles: true });
  Object.defineProperties(event, {
    pointerType: { value: pointerType },
    clientX: { value: clientX },
  });
  fireEvent(svg, event);
}

function clientXForAge(age: number, domain: [number, number], box = rect) {
  return box.left + (xScale(age, domain) / W) * box.width;
}

function tooltipText(container: HTMLElement) {
  return container.querySelector(".chart-interaction-tooltip")?.textContent ?? "";
}

describe("tooltip placement", () => {
  const layout = { plotWidth: 300, plotLeft: 50, viewportWidth: 450, tooltipWidth: 120 };

  it("uses the right side when the measured width fits, including an exact fit", () => {
    expect(placeTooltip({ ...layout, anchor: 100 })).toBe(108);
    expect(placeTooltip({ ...layout, anchor: 172 })).toBe(180);
  });

  it("moves the full width to the left when the right side runs out of room", () => {
    expect(placeTooltip({ ...layout, anchor: 173 })).toBe(45);
    expect(placeTooltip({ ...layout, anchor: 90, plotWidth: 180 })).toBe(-38);
  });

  it("accounts for the plot offset when clamping at either viewport edge", () => {
    expect(placeTooltip({ ...layout, anchor: 90, plotWidth: 180, plotLeft: 20, viewportWidth: 220 })).toBe(-14);
    expect(placeTooltip({ ...layout, anchor: 130, plotLeft: 110, viewportWidth: 240 })).toBe(4);
  });

  it("uses both viewport gutters when the natural width exceeds the available space", () => {
    expect(placeTooltip({ ...layout, anchor: 35, plotWidth: 75, plotLeft: 8, viewportWidth: 90 })).toBe(-2);
  });
});

describe("chart interactions through rendered charts", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("shows exact formatted line and spending-area values for the nearest age", () => {
    const points: IncomePoint[] = [
      { x: 40, income: 81_000, expenses: 72_000, shortfall: 0 },
      { x: 50, income: 123_456, expenses: 98_765, shortfall: 0 },
      { x: 60, income: 105_000, expenses: 112_000, shortfall: 7_000 },
    ];
    const view = render(chartWith(<IncomeSpendChart points={points} />));
    const svg = view.container.querySelector("svg.chart-interactive") as SVGSVGElement;
    setRect(svg);
    pointer(svg, "pointermove", "mouse", clientXForAge(50, [40, 60]));

    expect(tooltipText(view.container)).toContain("Age 50");
    expect(tooltipText(view.container)).toContain("Income$123,456");
    expect(tooltipText(view.container)).toContain("Spending$98,765");
    expect(tooltipText(view.container)).toContain("Shortfall$0");
    expect(svg.querySelector("polyline")?.getAttribute("points")).toContain(",");
    expect(svg.querySelector("path")?.getAttribute("d")).toContain("Z");
  });

  it("shows each stacked-area tax value and total at the selected age", () => {
    const view = render(
      chartWith(
        <TaxStackChart
          points={[
            { x: 65, federal: 10_000, provincial: 5_000, surtax: 1_000, oasClawback: 0, ontarioNet: 0, total: 16_000 },
            {
              x: 66,
              federal: 12_345,
              provincial: 6_789,
              surtax: 1_234,
              oasClawback: 2_000,
              ontarioNet: 0,
              total: 22_368,
            },
          ]}
        />,
      ),
    );
    const svg = view.container.querySelector("svg.chart-interactive") as SVGSVGElement;
    setRect(svg);
    pointer(svg, "pointermove", "mouse", clientXForAge(66, [65, 66]));

    const text = tooltipText(view.container);
    expect(text).toContain("Age 66");
    expect(text).toContain("Federal$12,345");
    expect(text).toContain("Provincial$6,789");
    expect(text).toContain("Surtax$1,234");
    expect(text).toContain("OAS clawback$2,000");
    expect(text).toContain("Total tax$22,368");
    expect(svg.querySelectorAll("path[data-series]")).toHaveLength(5);
  });

  it("shows account-by-account bar values, debt sign, and net worth", () => {
    const view = render(
      chartWith(
        <NetWorthChart
          points={[
            {
              x: 70,
              tfsa: 120_000,
              rrsp: 340_000,
              nonreg: 45_000,
              cash: 15_000,
              home: 700_000,
              otherAssets: 8_000,
              debt: 180_000,
              netWorth: 1_048_000,
            },
            {
              x: 71,
              tfsa: 125_000,
              rrsp: 350_000,
              nonreg: 50_000,
              cash: 18_000,
              home: 710_000,
              otherAssets: 9_000,
              debt: 175_000,
              netWorth: 1_087_000,
            },
          ]}
        />,
      ),
    );
    const svg = view.container.querySelector("svg.chart-interactive") as SVGSVGElement;
    setRect(svg);
    pointer(svg, "pointermove", "mouse", clientXForAge(71, [70, 71]));

    const text = tooltipText(view.container);
    expect(text).toContain("Age 71");
    expect(text).toContain("TFSA$125,000");
    expect(text).toContain("RRSP$350,000");
    expect(text).toContain("Cash$18,000");
    expect(text).toContain("Debt (owed)-$175,000");
    expect(text).toContain("Net worth$1,087,000");
    expect(svg.querySelector('[data-bar-age="71"]')).toBeTruthy();
  });

  it("supports focus, arrows, Home, End, and Escape without dropping SVG focus", () => {
    const points: IncomePoint[] = [
      { x: 45, income: 10_000, expenses: 8_000, shortfall: 0 },
      { x: 55, income: 20_000, expenses: 15_000, shortfall: 0 },
      { x: 65, income: 30_000, expenses: 28_000, shortfall: 0 },
    ];
    const view = render(chartWith(<IncomeSpendChart points={points} />));
    const svg = view.container.querySelector("svg.chart-interactive") as SVGSVGElement;

    fireEvent.focus(svg);
    expect(view.container.querySelector('[role="status"]')?.textContent).toContain("Age 45");
    fireEvent.keyDown(svg, { key: "ArrowRight" });
    expect(view.container.querySelector('[role="status"]')?.textContent).toContain("Age 55");
    fireEvent.keyDown(svg, { key: "End" });
    expect(view.container.querySelector('[role="status"]')?.textContent).toContain("Age 65");
    fireEvent.keyDown(svg, { key: "ArrowLeft" });
    expect(view.container.querySelector('[role="status"]')?.textContent).toContain("Age 55");
    fireEvent.keyDown(svg, { key: "Home" });
    expect(view.container.querySelector('[role="status"]')?.textContent).toContain("Age 45");
    fireEvent.keyDown(svg, { key: "Escape" });
    expect(view.container.querySelector(".chart-interaction-tooltip")).toBeNull();
  });

  it("leaves a clicked point silent and announces it when reached with keyboard focus", () => {
    const points: IncomePoint[] = [45, 55, 65].map((x) => ({
      x,
      income: 10_000,
      expenses: 8_000,
      shortfall: 0,
    }));
    const view = render(chartWith(<IncomeSpendChart points={points} />));
    const svg = view.container.querySelector<SVGSVGElement>("svg.chart-interactive")!;
    setRect(svg);
    const focusVisible = vi.spyOn(svg, "matches").mockReturnValue(false);
    const target = clientXForAge(55, [45, 65]);
    pointer(svg, "pointerdown", "mouse", target);
    fireEvent.focus(svg);
    expect(focusVisible).toHaveBeenCalledWith(":focus-visible");
    expect(tooltipText(view.container)).toContain("Age 55");
    expect(view.queryByRole("status")).toBeNull();

    fireEvent.blur(svg);
    pointer(svg, "pointermove", "mouse", target);
    focusVisible.mockReturnValue(true);
    fireEvent.focus(svg);
    expect(view.getByRole("status").textContent).toContain("Age 55");
  });

  it("keeps a tap tooltip after touch pointerleave, then dismisses it for mouse leave", () => {
    const view = render(
      chartWith(
        <IncomeSpendChart
          points={[
            { x: 45, income: 10_000, expenses: 8_000, shortfall: 0 },
            { x: 55, income: 20_000, expenses: 15_000, shortfall: 0 },
          ]}
        />,
      ),
    );
    const svg = view.container.querySelector("svg.chart-interactive") as SVGSVGElement;
    setRect(svg);
    const targetX = clientXForAge(55, [45, 55]);
    pointer(svg, "pointerdown", "touch", targetX);
    pointer(svg, "pointerup", "touch", targetX);
    pointer(svg, "pointerout", "touch", targetX);
    expect(tooltipText(view.container)).toContain("Age 55");

    pointer(svg, "pointerout", "mouse", targetX);
    expect(view.container.querySelector(".chart-interaction-tooltip")).toBeNull();
  });

  it("shares exact ages and dots within a group, with one tooltip and keyboard announcement", () => {
    const points: IncomePoint[] = [45, 55, 65].map((x) => ({
      x,
      income: 10_000,
      expenses: 8_000,
      shortfall: 0,
    }));
    const view = render(
      <>
        <ChartInteractionProvider>
          {chartWith(<IncomeSpendChart points={points} />)}
          {chartWith(<IncomeSpendChart points={points.slice(1)} />)}
        </ChartInteractionProvider>
        <ChartInteractionProvider>{chartWith(<IncomeSpendChart points={points} />)}</ChartInteractionProvider>
      </>,
    );
    const [source, peer, separate] = view.container.querySelectorAll<SVGSVGElement>("svg.chart-interactive");
    const peerCrosshair = () => peer!.querySelector(".chart-interaction-crosshair");
    setRect(source!);

    pointer(source!, "pointermove", "mouse", clientXForAge(55, [45, 65]));
    expect(tooltipText(source!.parentElement!)).toContain("Age 55");
    expect(peerCrosshair()?.getAttribute("x1")).toBe(String(xScale(55, [55, 65])));
    expect(peer!.querySelectorAll(".chart-interaction-marker")).toHaveLength(2);
    expect(separate!.querySelector(".chart-interaction-crosshair")).toBeNull();
    expect(view.container.querySelectorAll(".chart-interaction-tooltip")).toHaveLength(1);
    expect(view.queryByRole("status")).toBeNull();

    fireEvent.keyDown(source!, { key: "ArrowRight" });
    expect(view.getByRole("status").textContent).toContain("Age 65");
    fireEvent.keyDown(peer!, { key: "ArrowLeft" });
    expect(tooltipText(peer!.parentElement!)).toContain("Age 55");

    pointer(source!, "pointermove", "mouse", clientXForAge(45, [45, 65]));
    expect(peerCrosshair()).toBeNull();
    expect(peer!.querySelector(".chart-interaction-marker")).toBeNull();

    const lastX = clientXForAge(65, [45, 65]);
    pointer(source!, "pointerdown", "touch", lastX);
    pointer(source!, "pointerup", "touch", lastX);
    pointer(source!, "pointerout", "touch", lastX);
    expect(peerCrosshair()?.getAttribute("x1")).toBe(String(xScale(65, [55, 65])));
    pointer(source!, "pointerout", "mouse", lastX);
    expect(view.container.querySelector(".chart-interaction-crosshair")).toBeNull();
    expect(view.container.querySelector(".chart-interaction-tooltip")).toBeNull();

    pointer(source!, "pointermove", "mouse", lastX);
    fireEvent.focus(peer!);
    expect(view.getByRole("status").textContent).toContain("Age 65");
    expect(tooltipText(peer!.parentElement!)).toContain("Age 65");
    expect(tooltipText(source!.parentElement!)).toBe("");
    expect(source!.querySelector(".chart-interaction-crosshair")?.getAttribute("x1")).toBe(
      String(xScale(65, [45, 65])),
    );
    fireEvent.blur(peer!);
    expect(view.queryByRole("status")).toBeNull();
    expect(view.container.querySelector(".chart-interaction-crosshair")).toBeNull();
  });

  it("updates each overlay without rendering the plot again", () => {
    const ages = [45, 55, 65];
    const domain: [number, number] = [45, 65];
    const Plot = vi.fn(() => <path d="M0 0 L1 1" />);
    const chart = () => (
      <InteractiveChart
        ages={ages}
        xDomain={domain}
        renderMarkers={(index) => <ChartCrosshair x={xScale(ages[index]!, domain)} />}
        renderTooltip={() => null}
      >
        <Plot />
      </InteractiveChart>
    );
    const view = render(
      <ChartInteractionProvider>
        {chart()}
        {chart()}
      </ChartInteractionProvider>,
    );
    const svg = view.container.querySelector<SVGSVGElement>("svg.chart-interactive")!;
    fireEvent.keyDown(svg, { key: "Home" });
    fireEvent.keyDown(svg, { key: "End" });
    const crosshairs = view.container.querySelectorAll(".chart-interaction-crosshair");
    expect([...crosshairs].map((line) => line.getAttribute("x1"))).toEqual(Array(2).fill(String(xScale(65, domain))));
    expect(Plot).toHaveBeenCalledTimes(2);
  });

  it("clears active ages across long, short, empty, and changed datasets", () => {
    const long: IncomePoint[] = [
      { x: 45, income: 10_000, expenses: 8_000, shortfall: 0 },
      { x: 55, income: 20_000, expenses: 15_000, shortfall: 0 },
      { x: 65, income: 30_000, expenses: 28_000, shortfall: 0 },
    ];
    const short = long.slice(0, 2);
    const view = render(chartWith(<IncomeSpendChart points={long} />));
    let svg = view.container.querySelector("svg.chart-interactive") as SVGSVGElement;
    setRect(svg);
    svg.focus();
    fireEvent.keyDown(svg, { key: "End" });
    expect(tooltipText(view.container)).toContain("Age 65");

    view.rerender(chartWith(<IncomeSpendChart points={short} />));
    expect(view.container.querySelector(".chart-interaction-tooltip")).toBeNull();
    expect(view.container.textContent).not.toContain("Age 65");

    view.rerender(chartWith(<IncomeSpendChart points={[]} />));
    expect(view.container.querySelector("svg[aria-label='No data']")).toBeTruthy();
    expect(view.container.querySelector(".chart-interaction-tooltip")).toBeNull();

    const changed: IncomePoint[] = [
      { x: 70, income: 70_000, expenses: 60_000, shortfall: 0 },
      { x: 80, income: 80_000, expenses: 70_000, shortfall: 0 },
    ];
    view.rerender(chartWith(<IncomeSpendChart points={changed} />));
    expect(view.container.querySelector(".chart-interaction-tooltip")).toBeNull();
    svg = view.container.querySelector("svg.chart-interactive") as SVGSVGElement;
    setRect(svg);
    fireEvent.focus(svg);
    expect(tooltipText(view.container)).toContain("Age 70");
    expect(tooltipText(view.container)).not.toContain("Age 45");
  });

  it("flips a full-width tooltip after the plot container resizes", () => {
    let notifyResize: (() => void) | undefined;
    const observeTooltip = vi.fn();
    const observeTarget = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          observeTooltip();
          notifyResize = () => callback([], this as unknown as ResizeObserver);
        }
        observe(target: Element) {
          observeTarget(target);
        }
        disconnect() {}
      },
    );
    const viewportWidth = vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1024);
    const view = render(
      chartWith(
        <IncomeSpendChart
          points={[
            { x: 45, income: 10_000, expenses: 8_000, shortfall: 0 },
            { x: 55, income: 20_000, expenses: 15_000, shortfall: 0 },
            { x: 65, income: 30_000, expenses: 25_000, shortfall: 0 },
          ]}
        />,
      ),
    );
    const plot = view.container.querySelector(".chart-plot") as HTMLElement;
    setRect(plot);
    let plotWidth = 440;
    vi.spyOn(plot, "clientWidth", "get").mockImplementation(() => plotWidth);
    const svg = view.container.querySelector("svg.chart-interactive") as SVGSVGElement;
    setRect(svg);
    pointer(svg, "pointermove", "mouse", clientXForAge(55, [45, 65]));

    const tooltip = view.container.querySelector(".chart-interaction-tooltip") as HTMLElement;
    Object.defineProperty(tooltip, "offsetWidth", { configurable: true, value: 160 });
    const fraction = xScale(55, [45, 65]) / W;
    notifyResize?.();
    expect(Number.parseFloat(tooltip.style.left)).toBeCloseTo(fraction * plotWidth + 8);

    plotWidth = 320;
    notifyResize?.();
    expect(Number.parseFloat(tooltip.style.left) + tooltip.offsetWidth).toBeCloseTo(fraction * plotWidth - 8);

    pointer(svg, "pointermove", "mouse", clientXForAge(45, [45, 65]));
    notifyResize?.();
    expect(Number.parseFloat(tooltip.style.left)).toBeCloseTo((xScale(45, [45, 65]) / W) * plotWidth + 8);
    expect(observeTooltip).toHaveBeenCalledTimes(1);
    expect(observeTarget.mock.calls).toEqual([[plot], [tooltip]]);

    viewportWidth.mockReturnValue(120);
    fireEvent(window, new Event("resize"));
    expect(tooltip.style.getPropertyValue("--chart-tooltip-available-width")).toBe("108px");
    expect(Number.parseFloat(tooltip.style.left) + rect.left).toBe(6);
  });
});
