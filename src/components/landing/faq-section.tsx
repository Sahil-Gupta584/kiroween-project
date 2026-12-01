const FAQS = [
  {
    q: 'How does StakeFit work?',
    a: 'Pick your daily exercise (e.g. Deep Squats 3×15), set a daily stake in USDC (e.g. $5/day), and deposit the whole pot into a Solana escrow program from your Phantom wallet. Complete your reps on camera before your local midnight cutoff and that day is recorded on-chain; you can claim its stake back to your wallet right away. Miss a day and that day’s stake goes to the treasury.',
  },
  {
    q: 'Do I have to put money on the line?',
    a: 'Yes. The entire philosophy is built on behavioral loss aversion. Without stakes, skipping a workout costs zero dollars in the moment. When your own hard-earned money is on the line, the psychological friction of procrastination disappears.',
  },
  {
    q: 'Is my camera video recorded, uploaded, or saved?',
    a: 'Never. All camera tracking runs 100% locally on your computer. Video frames are processed in real time and immediately discarded. No video is ever recorded, saved to disk, or sent across the internet.',
  },
  {
    q: 'What happens if I miss a day?',
    a: 'If you don’t finish your required sets before your local midnight cutoff, that day’s stake can no longer be claimed and is sent to the treasury. Each day is settled once, for exactly one day’s stake. There are no rollovers or pause buttons. The remaining days continue normally.',
  },
  {
    q: 'Who holds my money?',
    a: 'A Solana program, not us. The escrow can only pay a day’s stake to your wallet (once the day is recorded as completed) or to the treasury (once the day’s deadline has passed). Our server’s only power is recording which days you completed, after it verifies your workout. This build runs on devnet with free test USDC, and we pay the network fees, so you never need SOL.',
  },
  {
    q: 'Do I need any special hardware or wearables?',
    a: 'No smartwatches, chest straps, or extra gadgets needed. Any standard laptop webcam or phone camera is all you need. The camera tracks your reps and movement right on your screen.',
  },
]

export function FaqSection() {
  return (
    <section id="faq" className="border-t border-[#0d1b2a14] bg-[#faf8f5] py-20 sm:py-28">
      <div className="mx-auto max-w-3xl px-5">
        <div className="text-center">
          <p className="inline-block rounded-full bg-[#eef3fb] px-3.5 py-1 text-xs font-bold tracking-wider text-[#5a6678] uppercase">
            FAQ
          </p>
          <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-[#0d1b2a] sm:text-5xl">
            The <span className="serif text-[#2b66f2]">obvious</span> questions.
          </h2>
        </div>

        {/* Exclusive HTML <details name="faq"> Accordion matching Screenly */}
        <div className="mt-12 divide-y divide-[#0d1b2a14] border-y border-[#0d1b2a14]">
          {FAQS.map((faq, index) => (
            <details
              key={faq.q}
              name="faq"
              className="group py-5 transition-colors"
              {...(index === 0 ? { open: true } : {})}
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-left font-display text-base font-bold text-[#0d1b2a] hover:text-[#2b66f2] sm:text-lg">
                <span>{faq.q}</span>
                <span className="shrink-0 text-2xl font-light text-[#5a6678] transition-transform duration-200 group-open:rotate-45">
                  +
                </span>
              </summary>
              <div className="mt-2.5 max-w-2xl pr-4 text-sm leading-relaxed text-[#5a6678]">
                <p>{faq.a}</p>
              </div>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
