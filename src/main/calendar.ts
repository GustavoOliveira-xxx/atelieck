import type { Project, Task } from '../shared/types'

function escape(text: string) {
  return text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
}

function fold(line: string) {
  const out: string[] = []
  let current = ''
  let size = 0
  for (const char of line) {
    const bytes = Buffer.byteLength(char)
    if (size + bytes > 73) {
      out.push(current)
      current = ' '
      size = 1
    }
    current += char
    size += bytes
  }
  return [...out, current].join('\r\n')
}

export function toCalendar(tasks: Task[], projects: Project[], now = new Date()) {
  const names = new Map(projects.map((project) => [project.id, project.name]))
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Atelie CK//Entregas//PT-BR', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Ateliê CK']
  for (const task of tasks) {
    if (!task.due) continue
    const start = task.due.replaceAll('-', '')
    const next = new Date(`${task.due}T12:00:00Z`)
    next.setUTCDate(next.getUTCDate() + 1)
    const project = task.projectId ? names.get(task.projectId) : null
    lines.push(
      'BEGIN:VEVENT', `UID:${task.id}@atelie-ck`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${start}`,
      `DTEND;VALUE=DATE:${next.toISOString().slice(0, 10).replaceAll('-', '')}`, `SUMMARY:${escape(project ? `${project}: ${task.title}` : task.title)}`
    )
    if (task.detail || task.url) lines.push(`DESCRIPTION:${escape([task.detail, task.url].filter(Boolean).join('\n'))}`)
    lines.push(`STATUS:${task.cat === 'fim' ? 'CONFIRMED' : 'TENTATIVE'}`, 'TRANSP:TRANSPARENT', 'END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}
