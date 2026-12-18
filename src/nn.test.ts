import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as tf from '@tensorflow/tfjs'
import { beforeAll, describe, expect, test } from 'vitest'
import { Tokenizer } from './nn'

const MODEL_NAME = 'acc85.95'
const MODEL_DIR = join(__dirname, '..', 'dist', 'res', 'models', MODEL_NAME)
const SEQ_LEN = 75

// tokenizer.json is a JSON string whose config.word_index is itself a JSON string
const tokenizerJson = JSON.parse(
  JSON.parse(readFileSync(join(MODEL_DIR, 'tokenizer.json'), 'utf8'))
)
const wordIndex: Record<string, number> = JSON.parse(tokenizerJson.config.word_index)

function makeTokenizer(): Tokenizer {
  ;(globalThis as any).chrome = { runtime: { getURL: (p: string) => p } }
  const tokenizer = new Tokenizer(MODEL_NAME, SEQ_LEN)
  tokenizer.wordMap = wordIndex as any
  return tokenizer
}

describe('Tokenizer', () => {
  test('removes stop words and keeps content words in order', () => {
    const tokenizer = makeTokenizer()
    const tokens = tokenizer.tokenize('I need a quick break from work')
    // sequences are left-padded with zeros to SEQ_LEN
    expect(tokens).toHaveLength(SEQ_LEN)
    // i, a, from are stop words; need, quick, break, work are content words
    expect(tokens.slice(-4)).toEqual(
      ['need', 'quick', 'break', 'work'].map((w) => wordIndex[w] ?? 0)
    )
    expect(wordIndex['break']).toBeGreaterThan(0)
    // stop words do not change the result
    expect(tokenizer.tokenize('the the the break')).toEqual(tokenizer.tokenize('break'))
  })

  test('different intents produce different token sequences', () => {
    const tokenizer = makeTokenizer()
    expect(tokenizer.tokenize('watch a tutorial on kubernetes networking')).not.toEqual(
      tokenizer.tokenize('watch funny cat videos')
    )
  })
})

describe('classifier end to end', () => {
  let model: tf.LayersModel

  beforeAll(async () => {
    await tf.setBackend('cpu')
    const manifest = JSON.parse(readFileSync(join(MODEL_DIR, 'model.json'), 'utf8'))
    const weights = readFileSync(join(MODEL_DIR, manifest.weightsManifest[0].paths[0]))
    const weightData = weights.buffer.slice(
      weights.byteOffset,
      weights.byteOffset + weights.byteLength
    )
    model = await tf.loadLayersModel(
      tf.io.fromMemory({
        modelTopology: manifest.modelTopology,
        weightSpecs: manifest.weightsManifest[0].weights,
        weightData,
      })
    )
  })

  async function score(intent: string): Promise<number> {
    const input = tf.tensor2d([makeTokenizer().tokenize(intent)])
    const output = model.predict(input) as tf.Tensor
    const value = (await output.data())[0]
    tf.dispose([input, output])
    return value
  }

  test('productive intents are accepted at the default threshold', async () => {
    expect(await score('I need a quick break from work')).toBeGreaterThan(0.5)
    expect(await score('watch a tutorial on kubernetes networking')).toBeGreaterThan(0.5)
  })

  test('unproductive intents are rejected at the default threshold', async () => {
    expect(await score('watch funny cat videos')).toBeLessThan(0.5)
  })
})
