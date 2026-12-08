import * as React from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CalendarClock, ClipboardCheck, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { ProgressBar } from '@/components/ProgressBar'
import * as dashboardApi from '@/services/dashboardApi'
import { cn } from '@/lib/utils'
import { formatDate } from '@/utils/format'
import type { ProductionBoardCard, ProductionBoardColumn, ProductionBoardColumnKey } from '@/types'

const DOT: Record<ProductionBoardColumnKey, string> = {
  masuk: 'bg-chart-5',
  Cutting: 'bg-chart-4',
  Sablon: 'bg-chart-2',
  Jahit: 'bg-chart-3',
  Finishing: 'bg-chart-1',
  pengiriman: 'bg-success',
}

function matches(card: ProductionBoardCard, query: string) {
  const haystack = [card.invoice_no, card.order_name, card.customer_name, card.jenis_category, ...card.people]
  return haystack.some((value) => value.toLowerCase().includes(query))
}

function BoardCard({ card, column }: { card: ProductionBoardCard; column: ProductionBoardColumnKey }) {
  const inStage = column !== 'masuk' && column !== 'pengiriman'
  return (
    <Link
      to={`/admin/orders/${card.id}`}
      className={cn(
        'bg-card hover:border-primary/40 flex flex-col gap-2 rounded-lg border p-3 text-left shadow-xs transition-colors',
        card.overdue && 'border-l-destructive border-l-2'
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground truncate text-xs">{card.invoice_no || '—'}</span>
        {card.jenis_category && (
          <Badge variant="outline" className="max-w-32 shrink truncate text-[10px]">
            {card.jenis_category}
          </Badge>
        )}
      </div>

      <div className="min-w-0">
        <p className="truncate text-sm font-semibold">{card.customer_name || 'Tanpa customer'}</p>
        <p className="text-muted-foreground truncate text-xs">
          {card.order_name || '—'}
          {card.qty > 0 && ` · ${card.qty} pcs`}
        </p>
      </div>

      {card.needs_audit && (
        <p className="bg-warning/10 text-warning flex items-center gap-1.5 rounded-md px-2 py-1 text-xs">
          <ClipboardCheck className="size-3.5 shrink-0" /> Menunggu audit owner
        </p>
      )}

      {inStage && (
        <div className="flex items-center gap-2">
          <ProgressBar value={card.stage_progress} status="in_progress" />
          <span className="text-muted-foreground text-[11px] tabular-nums">{Math.round(card.stage_progress * 100)}%</span>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-muted-foreground tabular-nums">
          {card.completed_task_count}/{card.task_count} task
        </span>
        {card.deadline ? (
          <span className={cn('flex items-center gap-1 tabular-nums', card.overdue ? 'text-destructive font-medium' : 'text-muted-foreground')}>
            {card.overdue ? <AlertTriangle className="size-3.5" /> : <CalendarClock className="size-3.5" />}
            {formatDate(card.deadline)}
          </span>
        ) : (
          <span className="text-muted-foreground">Tanpa deadline</span>
        )}
      </div>

      {card.people.length > 0 && (
        <p className="text-muted-foreground truncate border-t pt-2 text-xs">PIC: {card.people.join(', ')}</p>
      )}
    </Link>
  )
}

function BoardColumn({ column, query }: { column: ProductionBoardColumn; query: string }) {
  const visible = query ? column.orders.filter((c) => matches(c, query)) : column.orders
  const hidden = column.total - column.orders.length
  return (
    <section className="bg-muted/40 flex h-[calc(100vh-12rem)] max-h-[56rem] min-h-[28rem] w-72 shrink-0 flex-col gap-2 rounded-xl p-2">
      <header className="flex items-center gap-2 px-2 py-1">
        <span className={cn('size-2 rounded-full', DOT[column.key])} />
        <h3 className="text-sm font-semibold">{column.label}</h3>
        <Badge variant="secondary" className="ml-auto tabular-nums">
          {column.total}
        </Badge>
      </header>
      <div className="flex min-h-0 flex-col gap-2 overflow-y-auto">
        {visible.length === 0 ? (
          <p className="text-muted-foreground px-2 py-6 text-center text-xs">{query ? 'Tidak ada yang cocok' : 'Kosong'}</p>
        ) : (
          visible.map((card) => <BoardCard key={card.id} card={card} column={column.key} />)
        )}
        {hidden > 0 && !query && (
          <Link to="/admin/order" className="text-muted-foreground hover:text-foreground py-2 text-center text-xs">
            +{hidden} order lainnya
          </Link>
        )}
      </div>
    </section>
  )
}

export function ProductionBoard() {
  const [search, setSearch] = React.useState('')
  const { data, isLoading, isError } = useQuery({
    queryKey: ['dashboard', 'production-board'],
    queryFn: dashboardApi.getProductionBoard,
  })
  const query = search.trim().toLowerCase()

  return (
    <Card className="mt-4 shadow-sm">
      <CardHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <CardTitle>Papan Produksi</CardTitle>
          <p className="text-muted-foreground mt-1 text-sm">Posisi setiap order di tahap produksi, urut deadline terdekat.</p>
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari customer, order, invoice, PIC…"
            aria-label="Cari di papan produksi"
            className="pl-8"
          />
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="flex gap-3 overflow-hidden">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-[28rem] w-72 shrink-0 rounded-xl" />
            ))}
          </div>
        ) : isError || !data ? (
          <p className="text-muted-foreground py-6 text-center text-sm">Papan produksi tidak dapat dimuat.</p>
        ) : (
          <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-2">
            {data.map((column) => (
              <BoardColumn key={column.key} column={column} query={query} />
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
