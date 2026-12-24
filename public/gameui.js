// Rules before every game: the game starts only after "Start game".
(() => {
  const RULES = {
    escape: ['Escape the Lab', 'Hold the arrows to move.', 'Take the yellow keycard, then reach the green door.', 'Avoid red guards and red lasers, or you restart the floor.'],
    race: ['Turbo Race 3D', 'Both cars start after a 3 second countdown.', 'Use the arrows to change lanes.', 'Hitting a red barrier slows you down. First to the finish line wins.'],
    penalty: ['Penalty Shootout', 'You take turns to shoot and save.', 'Each picks left, center or right. A different side from the keeper is a goal.', '5 kicks each, then sudden death.'],
    boxing: ['Boxing Match', 'Both play at the same time.', 'A punch takes 8 health, or 1 if blocked.', 'A block lasts under a second. First to empty the other health bar wins.'],
    bomber: ['Bomber Friends', 'Move with the arrows and drop bombs.', 'A bomb explodes after 2 seconds and reaches 2 squares. Grey walls stop it.', 'Catch your friend in the blast and stay out of it.'],
    puzzle: ['Puzzle Race', 'Both get the same puzzle.', 'Tap a tile next to the gap to move it.', 'The first to put 1 to 8 in order wins.'],
    couple: ['Couple Match', 'Answer 5 questions, each choosing on your own phone.', 'Matching answers raise your score.'],
    tap: ['Tug of War', 'Tap Pull as fast as you can.', 'Lead by 20 pulls to win.'],
    bomb: ['Number Bomb', 'A secret number hides between 1 and 100.', 'Take turns guessing. The range shrinks each time.', 'Whoever guesses the secret number loses.'],
    rps: ['Rock Paper Scissors', 'Both choose in secret.', 'Rock beats scissors, scissors beats paper, paper beats rock.', 'First to 3 wins.'],
    tictactoe: ['Tic-Tac-Toe', 'Take turns placing X or O.', 'Get 3 in a row to win.'],
    connect4: ['Connect Four', 'Take turns dropping a disc into a column.', 'Get 4 in a row in any direction to win.'],
    ludo: ['Ludo Race', 'Take turns rolling the dice.', 'The first runner to reach 50 wins.'],
    reaction: ['Reaction Test', 'Wait for the light to turn green.', 'Then click as fast as you can.'],
    memory: ['Memory Match', 'Flip two cards at a time.', 'Find all 8 pairs in as few moves as you can.'],
    guess: ['Number Guess', 'Guess the hidden number.', 'Use each hint to get closer in fewer tries.'],
    typing: ['Typing Speed', 'Type the sentence shown.', 'Be fast and accurate to raise your words per minute.']
  };
  const modal = document.createElement('div');
  modal.className = 'modal hidden rules-modal';
  modal.innerHTML = '<div class="modal-card small"><button class="modal-close" aria-label="Close">×</button><h3></h3><ol></ol><button class="btn-primary">Start game</button></div>';
  document.body.append(modal);
  const [close, start] = modal.querySelectorAll('button');
  const list = lines => lines.map(t => Object.assign(document.createElement('li'), { textContent: t }));
  let pending = null, pass = false;
  close.onclick = () => modal.classList.add('hidden');
  start.onclick = () => {
    modal.classList.add('hidden');
    pass = true; pending.click(); pass = false;
  };
  document.addEventListener('click', e => {
    const b = e.target.closest('.play-btn, #inviteGameList button');
    const rule = b && RULES[b.dataset.game || b.dataset.type];
    if (!rule || pass) return;
    e.stopPropagation(); e.preventDefault();
    pending = b;
    start.hidden = false;
    modal.querySelector('h3').textContent = rule[0];
    modal.querySelector('ol').replaceChildren(...list(rule.slice(1)));
    modal.classList.remove('hidden');
  }, true);

  // instructions stay one tap away while playing; the button sits outside the part that redraws
  for (const id of ['#gameContainer', '#liveGameContainer']) {
    const box = document.querySelector(id);
    if (!box) continue;
    const help = document.createElement('button');
    help.type = 'button'; help.className = 'how-btn';
    help.innerHTML = '<i class="fas fa-circle-question"></i> How to play';
    box.before(help);
    help.onclick = () => {
      const title = box.querySelector('h3')?.textContent.trim();
      const rule = Object.values(RULES).find(r => r[0] === title);
      if (!rule) return;
      modal.querySelector('h3').textContent = rule[0];
      modal.querySelector('ol').replaceChildren(...list(rule.slice(1)));
      start.hidden = true;
      modal.classList.remove('hidden');
    };
  }

  // the invited player reads the same rules before accepting
  const invite = document.querySelector('#inviteNotif'), text = document.querySelector('#inviteNotifText');
  const inviteRules = document.createElement('ol');
  inviteRules.className = 'invite-rules';
  text.after(inviteRules);
  // watch only the message: watching the whole popup would see our own list and loop forever
  new MutationObserver(() => {
    const rule = Object.values(RULES).find(r => text.textContent.endsWith(r[0]));
    inviteRules.replaceChildren(...(rule ? list(rule.slice(1)) : []));
  }).observe(text, { subtree: true, childList: true, characterData: true });
})();
