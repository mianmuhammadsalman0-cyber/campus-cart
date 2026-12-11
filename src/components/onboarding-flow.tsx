"use client";

import Link from "next/link";
import { useState } from "react";

const steps = [
  {
    eyebrow: "WELCOME TO CAMPUSCART",
    title: <>Your Campus,<br /><em>Your Marketplace.</em></>,
    copy: "A better way for students to pass good things on. Find textbooks, room essentials, and everyday campus finds from people nearby.",
    icon: "✳",
    note: "GOOD FINDS, RIGHT AROUND THE CORNER",
  },
  {
    eyebrow: "MADE FOR STUDENT LIFE",
    title: <>Find it. Pass it on.<br /><em>Keep it local.</em></>,
    copy: "Browse student listings, chat before you decide, and agree on a public campus meetup. No pressure, just a more thoughtful way to buy and sell.",
    icon: "↗",
    note: "STUDENT TO STUDENT, CAMPUS TO CAMPUS",
  },
  {
    eyebrow: "A COMMUNITY THAT STARTS WITH YOU",
    title: <>A little trust<br />goes <em>a long way.</em></>,
    copy: "Join with your university email, verify your account, and meet up in a public campus place. Your campus community is just getting started.",
    icon: "♡",
    note: "VERIFY YOUR UNIVERSITY EMAIL TO JOIN",
  },
];

export function OnboardingFlow() {
  const [step, setStep] = useState(0);
  const current = steps[step];

  return (
    <section className="onboarding-card" aria-label="CampusCart introduction">
      <div className="onboarding-topline">
        <span className="onboarding-brand"><span className="brand-mark">c</span> campus<span>cart</span></span>
        <Link className="onboarding-skip" href="/">Skip intro <span aria-hidden="true">↗</span></Link>
      </div>

      <div className="onboarding-content">
        <div className="onboarding-copy" key={step}>
          <span className="eyebrow">{current.eyebrow}</span>
          <h1>{current.title}</h1>
          <p>{current.copy}</p>
          <div className="onboarding-actions">
            {step > 0 && <button className="button button-outline" type="button" onClick={() => setStep(step - 1)}>← Back</button>}
            {step < steps.length - 1 ? (
              <button className="button button-dark" type="button" onClick={() => setStep(step + 1)}>Next <span aria-hidden="true">→</span></button>
            ) : (
              <>
                <Link className="button button-dark" href="/signup">Join your campus <span aria-hidden="true">→</span></Link>
                <Link className="onboarding-login" href="/login">Already a member? Log in</Link>
              </>
            )}
            {step === 0 && <Link className="onboarding-login" href="/login">Already a member? Log in</Link>}
          </div>
        </div>

        <div className={`onboarding-art onboarding-art-${step + 1}`} aria-hidden="true">
          <div className="onboarding-orbit orbit-one" />
          <div className="onboarding-orbit orbit-two" />
          <div className="onboarding-sun" />
          <div className="onboarding-object object-main">{current.icon}</div>
          <div className="onboarding-object object-book">CAMPUS<br />FINDS</div>
          <div className="onboarding-object object-tag">GOOD<br />AS NEW</div>
          <span className="onboarding-art-caption">{current.note}</span>
          <span className="onboarding-spark spark-left">✦</span>
          <span className="onboarding-spark spark-right">✳</span>
        </div>
      </div>

      <div className="onboarding-bottom">
        <div className="onboarding-progress" aria-label={`Step ${step + 1} of ${steps.length}`}>
          {steps.map((item, index) => (
            <button
              aria-label={`Go to step ${index + 1}`}
              aria-current={index === step ? "step" : undefined}
              className={index === step ? "is-active" : ""}
              key={item.eyebrow}
              onClick={() => setStep(index)}
              type="button"
            />
          ))}
        </div>
        <span>MADE FOR THE CAMPUS COMMUNITY</span>
      </div>
    </section>
  );
}
