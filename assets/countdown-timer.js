if (!customElements.get('countdown-timer')){
  customElements.define('countdown-timer', class CountdownTimer extends HTMLElement {
    constructor() {
      super();

      this.duration = this.hasAttribute('timer-duration')?parseInt(this.getAttribute('timer-duration')):0;
      this.save_state = this.getAttribute('timer-save-state') === 'true';
      this.on_finish = this.hasAttribute('timer-on-finish')?this.getAttribute('timer-on-finish'):undefined;
      this.block_id = this.hasAttribute('timer-id')?this.getAttribute('timer-id'):undefined;
      this.originalText= this.innerText;
      this.timer = null;
      
      if(!this.block_id) {
        console.debug("Timer block ID is missing")
        return
      }
      
      this.render();

      const savedState = this.getSavedState();
      if (savedState && Number.isFinite(savedState.duration)) {
        this.duration = savedState.duration;
        this.render();
      }
    }

    connectedCallback() {
      if(!this.block_id) {
        console.debug("Timer block ID is missing")
        return
      }
      this.start();
    }

    disconnectedCallback() {
      clearInterval(this.timer);
    }

    start() {
      clearInterval(this.timer);

      this.timer = setInterval(() => {
        this.duration--;

        if (this.duration <= 0) {
          clearInterval(this.timer);
          this.clearState();
          this.onComplete();
        } else {
          this.saveState();
          this.render();
        }
      }, 1000);
    }

    getSavedState() {
      if (!this.save_state) return null;

      try {
        const state = JSON.parse(localStorage.getItem('countdownState') || '{}');
        return state[this.block_id] || null;
      } catch (error) {
        localStorage.removeItem('countdownState');
        return null;
      }
    }

    saveState() {
      if (!this.save_state) return;

      let state = {};
      try {
        state = JSON.parse(localStorage.getItem('countdownState') || '{}');
      } catch (error) {
        state = {};
      }

      state[this.block_id] = {
        duration: this.duration
      };
      
      localStorage.setItem('countdownState', JSON.stringify(state));
    }

    clearState() {
      if (!this.save_state) return;

      try {
        const state = JSON.parse(localStorage.getItem('countdownState') || '{}');
        delete state[this.block_id];
        if (Object.keys(state).length) {
          localStorage.setItem('countdownState', JSON.stringify(state));
        } else {
          localStorage.removeItem('countdownState');
        }
      } catch (error) {
        localStorage.removeItem('countdownState');
      }
    }

    render() {
      var days = Math.floor(this.duration / (24 * 60 * 60));
      var hours = Math.floor((this.duration % (24 * 60 * 60)) / (60 * 60));
      var minutes = Math.floor((this.duration % (60 * 60)) / 60);
      var seconds = Math.floor(this.duration % 60);

      this.querySelectorAll('span').forEach((span) => {
        switch (span.className) {
          case 'countdown-timer-days':
            span.innerText = days > 9 ? days : "0" + days;
            break;
          case 'countdown-timer-hours':
            span.innerText = hours > 9 ? hours : "0" + hours;
            break;
          case 'countdown-timer-minutes':
            span.innerText = minutes > 9 ? minutes : "0" + minutes;
            break;
          case 'countdown-timer-seconds':
            span.innerText = seconds > 9 ? seconds : "0" + seconds;
            break;
        }
      });
    }

    onComplete() {
      if (this.on_finish) {
        this.setText(this.on_finish);
      } else {
        this.start();
      }
    }

    setText(text) {
      this.innerText = `<div>${text}</div>`;
      this.clearState();
    }
  })
}
