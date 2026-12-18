(() => {
  'use strict';

  const prefersReducedMotion = () =>
    Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function initScrollAndMotion() {
    if (prefersReducedMotion()) return;

    // GSAP & ScrollTrigger animations (native wheel/trackpad scrolling avoids Lenis/CSS smooth-scroll drift)
    if (window.gsap) {
      const gsap = window.gsap;
      if (window.ScrollTrigger) gsap.registerPlugin(window.ScrollTrigger);

      gsap.from('.reveal-hero', {
        y: 36,
        opacity: 0,
        duration: 1.05,
        stagger: 0.11,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
      });

      if (window.ScrollTrigger) {
        gsap.utils.toArray('.split-reveal, .pillar-row').forEach((el) => {
          gsap.from(el, {
            y: 28,
            opacity: 0,
            duration: 0.85,
            ease: 'power2.out',
            clearProps: 'transform,opacity',
            scrollTrigger: {
              trigger: el,
              start: 'top 86%',
              once: true,
            },
          });
        });
      }
    }

    // Gentle magnetic hover buttons on fine pointer devices (clamped to avoid hitbox drift)
    if (window.matchMedia('(pointer: fine)').matches) {
      document.querySelectorAll('.magnetic-btn').forEach((btn) => {
        btn.addEventListener('pointermove', (e) => {
          const rect = btn.getBoundingClientRect();
          const dx = Math.max(-5, Math.min(5, (e.clientX - (rect.left + rect.width / 2)) * 0.06));
          const dy = Math.max(-4, Math.min(4, (e.clientY - (rect.top + rect.height / 2)) * 0.08));
          btn.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
        });
        btn.addEventListener('pointerleave', () => {
          btn.style.transform = '';
        });
      });

      const cursor = document.getElementById('customCursor');
      if (cursor) {
        let visible = false;
        window.addEventListener(
          'pointermove',
          (e) => {
            if (!visible) {
              visible = true;
              cursor.classList.add('is-visible');
            }
            cursor.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0)`;
            const interactive = e.target.closest('button, a, input, select, textarea, .room-showcase-card');
            cursor.classList.toggle('is-active', Boolean(interactive));
          },
          { passive: true }
        );
      }
    }
  }

  window.SoundWaveScene = {
    setAudioEnergySource() {},
    init() {
      initScrollAndMotion();
    },
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => window.SoundWaveScene.init());
  } else {
    window.SoundWaveScene.init();
  }
})();
