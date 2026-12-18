import {createSystem} from './runtime.mjs'
import {seed} from './seed.mjs'
import {icon} from './icons.mjs'

// Every interaction is confined to the built-in examples. No guest, storage,
// command input, or AI account is connected to this short-lived workspace.
export function showPreview(root) {
  const system = createSystem({store:{snapshot:seed, mode:'memory', save:async()=>{}}})
  const get = id => system.read('object.get',{id})
  const rows = get('sky').rows
  let mode = 'chart'
  system.register('ui.table','Switch the preview view.',{
    id:{type:'string',enum:['sky']}, mode:{type:'string',enum:['chart','table']}
  },['id','mode'],args=>{ mode = args.mode },false)

  const features = [
    ['views','chart','Agent demo'],
    ['notes','link','Shared notes'],
    ['tasks','tasks','Tasks']
  ]
  root.innerHTML = `
    <div class="features" role="group" aria-label="Try OrbitOS features">
      ${features.map(([id,glyph,label])=>`<button data-feature="${id}" aria-pressed="false">${icon(glyph)}${label}</button>`).join('')}
    </div>
    <div class="example"></div>
    <div class="command">${icon('terminal',16)}<code aria-label="Equivalent OrbitOS command"></code></div>`
  const body = root.querySelector('.example')
  const code = root.querySelector('code')
  const tabs = root.querySelectorAll('[data-feature]')
  const describe = (name,args) => { code.textContent = `orbit ${name} '${JSON.stringify(args)}'` }
  function chart() {
    const points = rows.map((row,i)=>[i*75,100-row['Cloud cover']*1.28])
    const path = points.map(([x,y],i)=>i ? `C${x-39} ${points[i-1][1]} ${x-36} ${y} ${x} ${y}` : `M${x} ${y}`).join(' ')
    return `<div class="graph" role="img" aria-label="Cloud cover by hour. ${rows.map(r=>r.Time+' '+r['Cloud cover']+'%').join(', ')}">
      <svg viewBox="0 0 450 100" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="area" x2="0" y2="1">
          <stop stop-color="#7761ec" stop-opacity=".32"/><stop offset="1" stop-color="#7761ec" stop-opacity=".03"/>
        </linearGradient></defs>
        <path d="M0 0h450M0 50h450M0 100h450" fill="none" stroke="#d6d4e6" stroke-dasharray="3 4"/>
        <path d="${path}V100H0Z" fill="url(#area)"/>
        <path d="${path}" fill="none" stroke="#5e47d5" stroke-width="2.5" vector-effect="non-scaling-stroke"/>
      </svg>
      ${points.map(([x,y],i)=>`<span style="left:${x/4.5}%;--y:${y}%"><b>${rows[i]['Cloud cover']}%</b><small>${rows[i].Time}</small></span>`).join('')}
    </div>`
  }
  function table(best) {
    return `<table aria-label="Sky readings"><tbody>
      ${Object.keys(rows[0]).map(key=>`<tr><th scope="row">${key}</th>${rows.map(row=>`<td${row.Time===best?.Time?' class="best"':''}>${row[key]}${key==='Cloud cover'?'%':''}</td>`).join('')}</tr>`).join('')}
    </tbody></table>`
  }
  function views() {
    body.innerHTML = `<div class="example-head">
      <h2>Sky readings</h2>
      <div class="modes" role="group" aria-label="View sky readings">
        <button data-mode="chart">${icon('chart',16)}Chart</button>
        <button data-mode="table">${icon('table',16)}Table</button>
      </div></div>
      <p>Try an agent’s steps on sample data. This preview runs locally.</p>
      <div class="readings"></div>
      <div class="agent-example">
        <span role="status">Which hour has the clearest sky?</span>
        <button type="button" class="run">${icon('play',16)}Run example</button>
      </div>`
    const example = body.querySelector('.agent-example')
    const ask = example.querySelector('button')
    const answer = example.querySelector('[role=status]')
    function draw(best) {
      for (const button of body.querySelectorAll('[data-mode]'))
        button.setAttribute('aria-pressed',String(button.dataset.mode===mode))
      const readings = body.querySelector('.readings')
      readings.innerHTML = mode==='chart' ? chart() : table(best)
      describe('ui.table',{id:'sky',mode})
      if (best) {
        code.textContent = `orbit object.get '{"id":"sky"}'\n` + code.textContent
        const cell = readings.querySelector('td.best')
        readings.scrollLeft += Math.max(0,cell.getBoundingClientRect().right-readings.getBoundingClientRect().right)
      }
    }
    async function choose(next,best) {
      await system.run('ui.table',{id:'sky',mode:next})
      draw(best)
      answer.textContent = best
        ? `${best.Time} has the clearest sky at ${best['Cloud cover']}% cloud cover.`
        : 'Which hour has the clearest sky?'
      ask.innerHTML = best ? 'Reset' : icon('play',16)+'Run example'
      ask.onclick = best ? () => choose('chart') : runExample
    }
    function runExample() {
      // Rehearse the two Orbit commands locally, without a model or a VM.
      const best = get('sky').rows.reduce((a,b)=>a['Cloud cover']<=b['Cloud cover'] ? a : b)
      return choose('table', best)
    }
    ask.onclick = runExample
    for (const button of body.querySelectorAll('[data-mode]'))
      button.onclick = () => choose(button.dataset.mode)
    draw()
  }
  function notes() {
    const times = ['23:00','22:00','21:00']
    body.innerHTML = `<div class="example-head"><h2>One note, two documents</h2></div>
      <p>Change the viewing time. Both documents follow the same note.</p>
      <label class="note-edit">${icon('note')} Best visibility
        <select aria-label="Best visibility">${times.map(time=>`<option>${time}</option>`).join('')}</select>
      </label>
      <div class="linked" aria-live="polite"></div>`
    const select = body.querySelector('select')
    function draw() {
      const note = get('outlook')
      select.value = times.find(time=>note.body.includes(time))
      const docs = system.read('object.backlinks',{id:note.id}).filter(doc=>doc.type==='document')
      const list = body.querySelector('.linked')
      list.replaceChildren()
      for (const doc of docs) {
        const item = document.createElement('div')
        const linked = system.read('object.resolve',{id:doc.id,depth:1}).linked.find(n=>n.id===note.id)
        item.innerHTML = icon('document',16)+'<span></span><strong></strong>'
        item.querySelector('span').textContent = doc.title
        item.querySelector('strong').textContent = times.find(t=>linked.body.includes(t))
        list.append(item)
      }
      describe('object.get',{id:note.id})
    }
    select.onchange = async () => {
      const args = {id:'outlook',body:`Best visibility at ${select.value}.`}
      await system.run('object.update',args)
      draw()
      describe('object.update',args)
    }
    draw()
  }
  function tasks() {
    const task = get('check')
    const args = task.status==='done' ? {id:'check',restart:true} : {id:'check'}
    body.innerHTML = `<div class="example-head">
      <h2>Review observations</h2>
      <button class="run">${icon('play',16)}${args.restart?'Run again':'Run task'}</button>
      </div>
      <p>Run two commands as one task. Each step keeps its result.</p>
      <ol class="steps" aria-live="polite"></ol>`
    const list = body.querySelector('.steps')
    const run = body.querySelector('.run')
    function draw(result) {
      list.innerHTML = ''
      const labels = ['Read the sky data','Find linked documents']
      result.steps.forEach((step,index)=>{
        const data = result.results[index]?.value
        const row = document.createElement('li')
        const count = !data ? 'Ready' : index===0 ? data.rows.length+' readings' : data.filter(o=>o.type==='document').length+' documents'
        row.innerHTML = `${data?icon('task',20):icon('play',18)}<span>${labels[index]}<code>${step.name}</code></span><strong>${count}</strong>`
        row.classList.toggle('complete',!!data)
        list.append(row)
      })
    }
    draw(task)
    describe('task.run',args)
    run.onclick = async () => {
      run.disabled = true
      try {
        const result = await system.run('task.run',args)
        draw(result)
        run.innerHTML = icon('play',16)+'Run again'
        args.restart = true
      } catch {
        run.textContent = 'Retry task'
      } finally { run.disabled = false }
    }
  }
  function open(id) {
    for (const tab of tabs) tab.setAttribute('aria-pressed',String(tab.dataset.feature===id))
    const draw = {views,notes,tasks}[id]
    draw()
  }
  for (const tab of tabs) tab.onclick = () => open(tab.dataset.feature)
  open('views')
  root.hidden = false
}
