import {useId, useMemo, useState} from 'react'
import type {Item} from './types'
import {Icon} from './Icon'

type Props = {objects: Item[], open: (id: string) => void}
type Node = {item: Item, column: number, x: number, y: number}
type Edge = {from: Node, to: Node, d: string}

const width = 640
const box = 156
const row = 88
const percent = (n: number) => n * 100 / width + '%'

// Sources on the left, shared intermediaries in the center, leaves on the
// right. A link between two intermediaries bends around the column, so this
// layout works even when the objects reference each other in a cycle.
function route(a: Node, b: Node, via: number) {
  if (a.column === b.column) {
    const side = a.y < b.y ? 1 : -1
    const x = a.x + side * box / 2
    const bend = x + side * Math.min(68, 28 + Math.abs(b.y - a.y) / 10)
    return `M${x} ${a.y} C${bend} ${a.y},${bend} ${b.y},${x + side * 3} ${b.y}`
  }
  const start = a.x + box / 2
  const end = b.x - box / 2 - 3
  if (b.column - a.column === 2) {
    return `M${start} ${a.y} C207 ${a.y},207 ${via},242 ${via} H398 C433 ${via},433 ${b.y},${end} ${b.y}`
  }
  const mid = (start + end) / 2
  return `M${start} ${a.y} C${mid} ${a.y},${mid} ${b.y},${end} ${b.y}`
}

function layout(objects: Item[]) {
  const index = new Map(objects.map(item => [item.id, item]))
  const incoming = new Map<string, Item[]>(objects.map(item => [item.id, []]))
  for (const item of objects) {
    for (const ref of item.refs) incoming.get(ref)?.push(item)
  }
  const loose: Item[] = []
  const groups: {nodes: Node[], edges: Edge[], height: number}[] = []
  const seen = new Set<string>()
  // Lay out each connected group independently, leaving unrelated objects
  // out of the paths. Iterative traversal avoids recursion on long chains.
  for (const root of objects) {
    if (seen.has(root.id)) continue
    const queue = [root]
    seen.add(root.id)
    for (const item of queue) {
      for (const neighbor of [...item.refs.map(id => index.get(id)!), ...incoming.get(item.id)!]) {
        if (!neighbor || seen.has(neighbor.id)) continue
        seen.add(neighbor.id)
        queue.push(neighbor)
      }
    }
    if (queue.length === 1) {
      loose.push(root)
      continue
    }
    const columns: Item[][] = [[], [], []]
    for (const item of queue) {
      const col = !item.refs.length ? 2 : incoming.get(item.id)!.length ? 1 : 0
      columns[col]!.push(item)
    }
    if (!columns[1]!.length) columns.splice(1, 1)
    const middle = columns.length === 3 ? columns[1]!.length : 0
    const height = Math.max(...columns.map(col => col.length * row), middle ? middle * row + 48 : 0)
    const nodes = columns.flatMap((col, column) => col.map((item, i) => ({
      item, column,
      x: columns.length === 2 ? [142, 498][column]! : [94, 320, 546][column]!,
      y: height * (i + .5) / col.length
    })))
    const positions = new Map(nodes.map(n => [n.item.id, n]))
    const edges: Edge[] = []
    const gap = height / (middle || 1)
    const margin = (gap / 2 - 34) / 2
    for (const from of nodes) {
      for (const id of from.item.refs) {
        const to = positions.get(id)
        if (!to) continue
        // Bypass the middle column through the nearest gap between nodes.
        const lane = Math.round((from.y * .75 + to.y * .25) / gap)
        const via = Math.max(margin, Math.min(height - margin, lane * gap))
        const spread = (to.y / height - .5) * Math.min(16, margin)
        edges.push({from, to, d: route(from, to, via + spread)})
      }
    }
    groups.push({nodes, edges, height})
  }
  return {groups, loose, index, incoming}
}

function Label({item}: {item: Item}) {
  return <><span className={'graph-kind graph-' + item.type}><Icon name={item.type} size={14}/>{item.type}</span>
    <span className="graph-title">{item.title}</span></>
}

export function Graph({objects, open}: Props) {
  const {groups, loose, index, incoming} = useMemo(() => layout(objects), [objects])
  const [focus, setFocus] = useState<string | null>(null)
  const marker = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const count = groups.reduce((total, g) => total + g.edges.length, 0)
  const selected = focus && index.get(focus)
  const related = (item: Item) => selected && (item.refs.includes(selected.id) || selected.refs.includes(item.id))
  const button = (item: Item) => <button className="graph-entry" key={item.id} type="button"
    title={item.title} onClick={() => open(item.id)}><Label item={item}/></button>

  return <div className="graph-root">
    <header className="graph-heading">
      <h1>Object graph</h1>
      <p>{objects.length} {objects.length === 1 ? 'object' : 'objects'} · {count} {count === 1 ? 'reference' : 'references'}</p>
    </header>
    {!count && <p className="graph-empty">{objects.length ? 'Link two objects to see how they connect.' : 'Create an object to start your graph.'}</p>}
    {count > 0 && <>
      <div className="graph-key"><span>Source</span>
        <svg width="33" height="12" aria-hidden="true"><path d="M0 6h31m-5-5 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.5"/></svg>
        <span>Referenced object</span>
      </div>
      <div className="graph-map">
        <svg width="0" height="0" className="graph-defs" aria-hidden="true">
          <defs>{['base','active'].map(tone => <marker key={tone} id={marker+tone} markerWidth="8" markerHeight="8"
            refX="7" refY="4" orient="auto" markerUnits="userSpaceOnUse">
            <path d="M0 0 8 4 0 8 1.5 4Z" fill={tone==='base' ? '#938dc5' : '#5849c8'}/>
          </marker>)}</defs>
        </svg>
        {groups.map(({nodes, edges, height}) => <div key={nodes[0]!.item.id} className="graph-group" style={{height}}>
          <svg viewBox={'0 0 '+width+' '+height} preserveAspectRatio="none" width="100%" height={height} aria-hidden="true">
            {edges.map(({from, to, d}) => {
              const active = from.item.id === focus || to.item.id === focus
              return <path key={from.item.id+'/'+to.item.id} d={d} fill="none" vectorEffect="non-scaling-stroke"
                stroke={active ? '#5849c8' : '#938dc5'} strokeWidth={active ? 2 : 1.4}
                opacity={selected && !active ? .28 : 1} markerEnd={'url(#'+marker+(active ? 'active' : 'base')+')'}/>
            })}
          </svg>
          {nodes.map(({item, x, y}) => {
            const parents = incoming.get(item.id)!
            const info = [item.title, ...item.refs.map(id => 'References '+index.get(id)?.title),
              ...parents.map(p => 'Used by '+p.title)].join('\n')
            return <button type="button" key={item.id} className={'graph-node'+(related(item) ? ' graph-related' : '')}
              style={{left: percent(x), top: y, width: percent(box)}} title={info}
              aria-label={item.type+' '+info} onClick={() => open(item.id)}
              onFocus={() => setFocus(item.id)} onBlur={() => setFocus(null)}
              onMouseEnter={() => setFocus(item.id)} onMouseLeave={() => setFocus(null)}>
              <Label item={item}/>
            </button>
          })}
        </div>)}
      </div>
      <div className="graph-compact">
        {objects.filter(item => item.refs.length).map(item => <div className="graph-pair" key={item.id}>
          {button(item)}<span className="graph-arrow"><Icon name="right" size={18}/></span>
          <div>{item.refs.map(id => button(index.get(id)!))}</div>
        </div>)}
      </div>
    </>}
    {loose.length > 0 && <>
      {count > 0 && <h2 className="graph-loose-heading">Unlinked objects</h2>}
      <div className="graph-loose">{loose.map(button)}</div>
    </>}
  </div>
}
