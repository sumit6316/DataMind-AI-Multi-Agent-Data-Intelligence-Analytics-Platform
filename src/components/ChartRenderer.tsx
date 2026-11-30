import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useTheme } from './ThemeProvider';
import { ChartOutput } from '../types/datamind';

export const CHART_PALETTES: Record<string, string[]> = {
  popart: ['#0f766e','#6475be','#ce8847','#478caa','#9b6ca2','#5d8268'],
  teal: ['#117f78','#409c95','#526d9b','#28635e','#849db1','#65977b'],
  mustard: ['#7464ba','#8b75a9','#ad83b5','#6d8fab','#826aae','#9388c4'],
};

interface ChartRendererProps {
  output: ChartOutput;
  palette?: string;
  height?: number;
  containerRef?: React.RefObject<HTMLDivElement | null>;
}

const tooltipStyle = {
  backgroundColor: 'var(--dm-surface)', color:'var(--dm-ink)',
  border: '1px solid var(--dm-border)',
  borderRadius: '10px',
  boxShadow: '0 4px 12px #11182712',
  fontSize: '12px',
  fontFamily: 'var(--font-sans)',
};

export function ChartRenderer({
  output,
  palette = 'teal',
  height = 340,
  containerRef,
}: ChartRendererProps) {
  const {reducedMotion} = useTheme();
  const anim = {isAnimationActive:!reducedMotion, animationDuration:240};
  const colors = CHART_PALETTES[palette] ?? CHART_PALETTES.popart;

  if (!output.data || output.data.length === 0) {
    return (
      <div
        style={{ height }}
        className="flex flex-col items-center justify-center border-2 border-dashed border-rule rounded-xl bg-inset p-6 text-center"
      >
        <p className="font-display font-bold text-base mb-1">No Plottable Points</p>
        <p className="text-xs text-muted max-w-sm">
          Check your selected X/Y columns, numeric compatibility, or active filter
          conditions.
        </p>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="w-full" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        {output.chartType === 'bar' || output.chartType === 'histogram' ? (
          <BarChart data={output.data} margin={{ top: 16, right: 20, left: 10, bottom: 24 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--dm-border)" />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 11, fill: 'var(--dm-muted)' }}
              label={{
                value: output.xLabel,
                position: 'insideBottom',
                offset: -14,
                fontSize: 12,
                fill: 'var(--dm-muted)',
              }}
            />
            <YAxis
              allowDecimals={output.yLabel !== 'Records' && output.chartType !== 'histogram'}
              tick={{ fontSize: 11, fill: 'var(--dm-muted)' }}
              label={{
                value: output.yLabel,
                angle: -90,
                position: 'insideLeft',
                fontSize: 12,
                fill: 'var(--dm-muted)',
              }}
            />
            <Tooltip contentStyle={tooltipStyle} />
            <Bar {...anim} maxBarSize={output.chartType === 'histogram' ? undefined : 84}
              dataKey="value"
              name={output.yLabel}
              fill={colors[0]}
              stroke="var(--dm-surface)"
              strokeWidth={1.5}
              radius={[4, 4, 0, 0]}
            >
              {output.data.map((_, idx) => (
                <Cell key={idx} fill={colors[idx % colors.length]} />
              ))}
            </Bar>
          </BarChart>
        ) : output.chartType === 'line' ? (
          <LineChart data={output.data} margin={{ top: 16, right: 20, left: 10, bottom: 24 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--dm-border)" />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 11, fill: 'var(--dm-muted)' }}
              label={{
                value: output.xLabel,
                position: 'insideBottom',
                offset: -14,
                fontSize: 12,
                fill: 'var(--dm-muted)',
              }}
            />
            <YAxis
              tick={{ fontSize: 11, fill: 'var(--dm-muted)' }}
              label={{
                value: output.yLabel,
                angle: -90,
                position: 'insideLeft',
                fontSize: 12,
                fill: 'var(--dm-muted)',
              }}
            />
            <Tooltip contentStyle={tooltipStyle} />
            <Legend />
            <Line {...anim}
              type="monotone"
              dataKey="value"
              name={output.yLabel}
              stroke={colors[0]}
              strokeWidth={3}
              dot={{ r: 4, fill: colors[2], stroke: 'var(--dm-surface)', strokeWidth: 1.5 }}
              activeDot={{ r: 6 }}
            />
          </LineChart>
        ) : output.chartType === 'pie' ? (
          <PieChart>
            <Tooltip contentStyle={tooltipStyle} />
            <Legend />
            <Pie {...anim}
              data={output.data}
              dataKey="value"
              nameKey="label"
              cx="50%"
              cy="50%"
              outerRadius={110}
              stroke="var(--dm-surface)"
              strokeWidth={1.5}
              label={({ name, percent }) =>
                `${String(name).slice(0, 14)} (${((percent ?? 0) * 100).toFixed(0)}%)`
              }
            >
              {output.data.map((_, idx) => (
                <Cell key={idx} fill={colors[idx % colors.length]} />
              ))}
            </Pie>
          </PieChart>
        ) : output.chartType === 'scatter' ? (
          <ScatterChart margin={{ top: 16, right: 20, left: 10, bottom: 24 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--dm-border)" />
            <XAxis
              type="number"
              dataKey="x"
              name={output.xLabel}
              tick={{ fontSize: 11, fill: 'var(--dm-muted)' }}
              label={{
                value: output.xLabel,
                position: 'insideBottom',
                offset: -14,
                fontSize: 12,
                fill: 'var(--dm-muted)',
              }}
            />
            <YAxis
              type="number"
              dataKey="y"
              name={output.yLabel}
              tick={{ fontSize: 11, fill: 'var(--dm-muted)' }}
              label={{
                value: output.yLabel,
                angle: -90,
                position: 'insideLeft',
                fontSize: 12,
                fill: 'var(--dm-muted)',
              }}
            />
            <Tooltip contentStyle={tooltipStyle} cursor={{ strokeDasharray: '3 3' }} />
            <Scatter {...anim} name={`${output.xLabel} vs ${output.yLabel}`} data={output.data} fill={colors[1]} />
          </ScatterChart>
        ) : (
          /* Boxes span the middle 50%, with the full observed range as whiskers. */
          <ComposedChart data={output.data} margin={{ top: 16, right: 20, left: 10, bottom: 24 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--dm-border)" />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 11, fill: 'var(--dm-muted)' }}
              label={{
                value: output.xLabel,
                position: 'insideBottom',
                offset: -14,
                fontSize: 12,
                fill: 'var(--dm-muted)',
              }}
            />
            <YAxis
              tick={{ fontSize: 11, fill: 'var(--dm-muted)' }}
              label={{
                value: output.yLabel,
                angle: -90,
                position: 'insideLeft',
                fontSize: 12,
                fill: 'var(--dm-muted)',
              }}
            />
            <Tooltip contentStyle={tooltipStyle} />
            <Bar {...anim} dataKey="iqrRange" name="Q1 – Q3" fill={colors[0]} shape={(props: any) => {
              const {x,y,width,height,payload:p} = props;
              const boxWidth = Math.max(6, Math.min(width * .62, 42)), mid=x+width/2;
              const scale = p.q3 !== p.q1 ? height/(p.q3-p.q1) : 0;
              const at=(v:number)=>y+(p.q3-v)*scale;
              return <g><title>{p.label}: min {p.min}, Q1 {p.q1}, median {p.median}, Q3 {p.q3}, max {p.max}</title>
                {scale!==0 && <g stroke={colors[0]}><line x1={mid} x2={mid} y1={at(p.min)} y2={at(p.max)}/>{[p.min,p.max].map((v,i)=><line key={i} x1={mid-boxWidth/4} x2={mid+boxWidth/4} y1={at(v)} y2={at(v)}/>)}</g>}
                <rect x={mid-boxWidth/2} width={boxWidth} y={y} height={Math.max(height,1)} fill={colors[0]} fillOpacity={.42} stroke={colors[0]}/>
                <line x1={mid-boxWidth/2} x2={mid+boxWidth/2} y1={at(p.median)} y2={at(p.median)} stroke={colors[0]} strokeWidth={2}/>
              </g>;
            }} />
            <Line {...anim} dataKey="max" name="Maximum" stroke="none" dot={{r:2,fill:colors[0]}} legendType="none"/>
            <Line {...anim} dataKey="min" name="Minimum" stroke="none" dot={{r:2,fill:colors[0]}} legendType="none"/>
            <Line {...anim} dataKey="median" name="Median" stroke="none" dot={false} legendType="none"/>
          </ComposedChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}
