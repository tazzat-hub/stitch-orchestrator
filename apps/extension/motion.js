function syncMotion(){document.body.classList.toggle('motion-paused',document.hidden);}
document.addEventListener('visibilitychange',syncMotion);syncMotion();
