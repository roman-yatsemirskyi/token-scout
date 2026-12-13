// Сверка: быстрая оценка Радара vs полный отчёт (живой прокси). Запуск: node --experimental-strip-types scripts/radar-vs-report.mts
import { assess } from '../src/features/scout/risk.ts'
const B = 'https://token-scout-proxy.vercel.app'
let n = 0,
  close = 0,
  same = 0
for (const kind of ['trending', 'new']) {
  const r = await (await fetch(`${B}/api/radar?kind=${kind}`)).json()
  for (const it of r.items.slice(0, 6)) {
    const rep = await (await fetch(`${B}/api/token?address=${it.address}`)).json()
    if (!rep.token) continue
    const v = assess(rep)
    n++
    if (Math.abs(v.score - it.quickScore) <= 15) close++
    const lvl = v.label === 'Looks OK' ? 'ok' : v.label === 'Be careful' ? 'warn' : 'danger'
    if (lvl === it.quickLevel) same++
    console.log(
      kind.padEnd(8),
      (it.symbol ?? '').padEnd(10),
      'quick',
      String(it.quickScore).padStart(3),
      it.quickLevel.padEnd(6),
      '| full',
      String(v.score).padStart(3),
      v.label,
    )
  }
}
console.log(`ИТОГ: ${n} токенов, расхождение ≤15: ${close}/${n}, тот же ярлык: ${same}/${n}`)
