import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

export default function RevenueChart({ data, formatCurrency }) {
  return <ResponsiveContainer width="100%" height="100%">
    <BarChart data={data} margin={{ top: 12, right: 16, left: 0, bottom: 0 }}>
      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e0e2ec" />
      <XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fill: '#687385', fontSize: 12 }} />
      <YAxis axisLine={false} tickLine={false} tick={{ fill: '#687385', fontSize: 12 }} tickFormatter={(value) => formatCurrency(value)} />
      <Tooltip formatter={(value) => formatCurrency(value)} />
      <Bar dataKey="revenue" fill="#2F75B5" radius={[6, 6, 0, 0]} />
    </BarChart>
  </ResponsiveContainer>;
}
