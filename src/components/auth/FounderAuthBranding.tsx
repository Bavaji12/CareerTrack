import { Briefcase } from 'lucide-react'
import founderPhoto from '@/assets/founder-bavaji.jpg'

export function FounderAuthBranding() {
  return (
    <section className="relative flex h-full flex-col items-center justify-center overflow-hidden px-6 py-8 text-center lg:px-10 lg:py-12">
      <div className="auth-orb auth-orb-one" aria-hidden="true" />
      <div className="auth-orb auth-orb-two" aria-hidden="true" />

      <div className="relative z-10 flex w-full flex-col items-center">
        <div className="flex items-center gap-2.5 rounded-full border border-white/60 bg-white/75 px-3 py-2 shadow-sm backdrop-blur-md dark:border-slate-700/60 dark:bg-slate-900/70">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-md shadow-indigo-600/20">
            <Briefcase className="h-4 w-4" />
          </span>
          <div className="text-left">
            <p className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">CareerTrack</p>
            <p className="text-[9px] font-semibold uppercase tracking-[0.18em] text-indigo-600 dark:text-indigo-400">
              Career Growth
            </p>
          </div>
        </div>

        <div className="founder-portrait-wrap mt-5 lg:mt-7">
          <div className="founder-portrait-ring">
            <img
              src={founderPhoto}
              alt="Bavaji, Founder of CareerTrack"
              className="h-full w-full object-cover object-top"
            />
          </div>
        </div>

        <div className="mt-5 max-w-sm lg:mt-7">
          <p className="text-lg font-semibold leading-tight text-slate-950 dark:text-white lg:text-2xl">
            Your Career. Your Opportunities.
          </p>
          <p className="mt-1 text-lg font-semibold text-indigo-600 dark:text-indigo-400 lg:text-2xl">
            Your Future.
          </p>
          <p className="mt-3 text-sm font-medium text-slate-600 dark:text-slate-300">
            Founded by <span className="font-bold text-slate-900 dark:text-white">Bavaji</span>
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Founder of CareerTrack
          </p>
        </div>
      </div>
    </section>
  )
}
