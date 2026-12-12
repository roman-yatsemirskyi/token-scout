import { Redirect, usePathname } from 'expo-router'

const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

// Unknown links never show the expo-router debug page ("Unmatched Route / Sitemap").
// A link that carries a token address (token-scout://token/<mint>, token-scout://<mint>) opens its report;
// anything else lands on Scout.
export default function NotFound() {
  const pathname = usePathname()
  const address = pathname.split('/').find((part) => MINT.test(part))
  if (address) return <Redirect href={{ params: { address }, pathname: '/report' }} />
  return <Redirect href="/" />
}
