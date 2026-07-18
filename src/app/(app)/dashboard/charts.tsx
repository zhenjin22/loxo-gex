"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";

type Datum = { name: string; chf: number };

function Chart({ title, data }: { title: string; data: Datum[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 4 }}>
            <XAxis
              dataKey="name"
              tick={{ fontSize: 11 }}
              interval={0}
              angle={-20}
              textAnchor="end"
              height={50}
            />
            <YAxis tick={{ fontSize: 11 }} width={60} />
            <Tooltip formatter={(v: number) => [`CHF ${v.toLocaleString("de-CH")}`, "Spend"]} />
            <Bar dataKey="chf" fill="#0AAAAC" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}

export function SpendCharts({
  byType,
  byPerson,
  byMonth,
}: {
  byType: Datum[];
  byPerson: Datum[];
  byMonth: Datum[];
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Chart title="Spend by expense type" data={byType} />
      <Chart title="Spend by person" data={byPerson} />
      <Chart title="Spend by month" data={byMonth} />
    </div>
  );
}
