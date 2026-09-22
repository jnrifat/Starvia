"use client";

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";

type Point = {
  date: string;
  revenue: number;
  cost: number;
  profit: number;
};

const chartConfig = {
  revenue: { label: "Revenue", color: "#8b5cf6" },
  cost: { label: "Cost", color: "#f59e0b" },
  profit: { label: "Profit", color: "#14b8a6" },
} satisfies ChartConfig;

export function FinancePerformanceChart({ data }: { data: Point[] }) {
  if (data.length === 0) {
    return (
      <div className="grid min-h-72 place-items-center rounded-2xl border border-dashed bg-muted/25 px-6 text-center">
        <div><p className="font-black">No completed orders in this period</p><p className="mt-1 text-sm text-muted-foreground">Revenue, costs, and profit will appear after delivery is completed.</p></div>
      </div>
    );
  }

  return (
    <ChartContainer config={chartConfig} className="h-80 w-full aspect-auto">
      <BarChart data={data} margin={{ left: 2, right: 8, top: 12 }} accessibilityLayer>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={9} />
        <YAxis tickLine={false} axisLine={false} width={48} tickFormatter={(value) => `$${value}`} />
        <ChartTooltip
          cursor={false}
          content={<ChartTooltipContent formatter={(value) => `$${Number(value).toFixed(2)}`} />}
        />
        <ChartLegend content={<ChartLegendContent />} />
        <Bar dataKey="revenue" fill="var(--color-revenue)" radius={[5, 5, 0, 0]} />
        <Bar dataKey="cost" fill="var(--color-cost)" radius={[5, 5, 0, 0]} />
        <Bar dataKey="profit" fill="var(--color-profit)" radius={[5, 5, 0, 0]} />
      </BarChart>
    </ChartContainer>
  );
}
