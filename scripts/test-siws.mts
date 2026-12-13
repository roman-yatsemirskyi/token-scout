// Sign In With Solana round trip as the phone sees it: a wallet signs, MWA hands back base64 strings,
// wallet-ui TextEncodes them. normalizeSiwsProof + verifySiwsProof must accept it and reject tampering.
import { createSignInMessageText } from '@solana/wallet-standard-util'
import { getAddressDecoder } from '@solana/kit'
import { webcrypto } from 'node:crypto'
import { createLocalSiwsInput, normalizeSiwsProof, verifySiwsProof } from '../src/features/seeker/seeker-siws.ts'

const subtle = webcrypto.subtle
const keys = (await subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair
const pub = new Uint8Array(await subtle.exportKey('raw', keys.publicKey))
const address = getAddressDecoder().decode(pub) as string

const input = createLocalSiwsInput({
  chainId: 'solana:mainnet',
  domain: 'token-scout',
  uri: 'token-scout://token-scout',
})
const message = new TextEncoder().encode(createSignInMessageText({ ...input, address } as never))
const signature = new Uint8Array(await subtle.sign('Ed25519', keys.privateKey, message))

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64')
const asWalletUi = (b: Uint8Array) => new TextEncoder().encode(b64(b)) // what wallet-ui returns today

let fails = 0
function check(name: string, got: boolean, want: boolean) {
  const ok = got === want
  if (!ok) fails++
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}: ${got}`)
}

check('raw bytes', verifySiwsProof(input, normalizeSiwsProof({ address, signature, signedMessage: message })), true)
check(
  'wallet-ui base64 text (bug before fix)',
  verifySiwsProof(input, { address, signature: asWalletUi(signature), signedMessage: asWalletUi(message) }),
  false,
)
check(
  'wallet-ui base64 text, normalized',
  verifySiwsProof(
    input,
    normalizeSiwsProof({ address, signature: asWalletUi(signature), signedMessage: asWalletUi(message) }),
  ),
  true,
)
const bad = signature.slice()
bad[5] ^= 1
check(
  'tampered signature',
  verifySiwsProof(
    input,
    normalizeSiwsProof({ address, signature: asWalletUi(bad), signedMessage: asWalletUi(message) }),
  ),
  false,
)
check(
  'other nonce',
  verifySiwsProof(
    { ...input, nonce: 'x' + input.nonce },
    normalizeSiwsProof({ address, signature: asWalletUi(signature), signedMessage: asWalletUi(message) }),
  ),
  false,
)
const other = getAddressDecoder().decode(new Uint8Array(32).fill(7)) as string
check(
  'other address',
  verifySiwsProof(
    input,
    normalizeSiwsProof({ address: other, signature: asWalletUi(signature), signedMessage: asWalletUi(message) }),
  ),
  false,
)
// Already-connected path: the app signs createSignInMessageText({...input, address}) as a plain message and
// the wallet returns message || signature (64 bytes).
const input2 = { ...input, address }
const text2 = new TextEncoder().encode(createSignInMessageText(input2 as never))
const sig2 = new Uint8Array(await subtle.sign('Ed25519', keys.privateKey, text2))
const signed2 = new Uint8Array([...text2, ...sig2])
const proof2 = {
  address,
  signature: signed2.slice(signed2.length - 64),
  signedMessage: signed2.slice(0, signed2.length - 64),
}
check('connected path: message||signature', verifySiwsProof(input2, proof2), true)
check(
  'connected path: signature only',
  verifySiwsProof(input2, { address, signature: sig2, signedMessage: text2 }),
  true,
)
const corrupted = text2.slice()
corrupted[120] ^= 0x20
check(
  'connected path: corrupted text (wallet base64url bug)',
  verifySiwsProof(input2, { address, signature: sig2, signedMessage: corrupted }),
  false,
)
console.log(fails ? `${fails} FAILED` : 'ALL PASS')
process.exit(fails ? 1 : 0)
