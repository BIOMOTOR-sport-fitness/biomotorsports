/* BIOMOTOR – Sport-specific SKILL test protocols (v321). Data only; the pages are in js/skill-tests.js. Sport ids are the ones of STSPORTS in js/app.js.
   Kinds:  hit = success or miss, N attempts · pts = points per attempt (0…mx), N attempts · of = successes out of a large number of attempts · tot = one total out of mx
           low = measured, lower is better, best of N trials · high = measured, higher is better, best of N trials · rate = coach rating 1–5 per criterion · sjft / si = calculated
   r = published source the test is based on. A test without r is a BIOMOTOR coaching test: a fixed, repeatable procedure, but NOT a published, validated test and without norms. */
(function(){
'use strict';
const R={
 ali:['Ali A, Williams C, Hulse M, et al.','Reliability and validity of two tests of soccer skill','J Sports Sci 2007;25(13):1461–1470'],
 russell:['Russell M, Benton D, Kingsley M','Reliability and construct validity of soccer skills tests that measure passing, shooting, and dribbling','J Sports Sci 2010;28(13):1399–1408'],
 phillips:['Phillips E, Portus M, Davids K, Renshaw I','Performance accuracy and functional variability in elite and developing fast bowlers','J Sci Med Sport 2012;15(2):182–188'],
 freeston:['Freeston J, Ferdinands R, Rooney K','Throwing velocity and accuracy in elite and sub-elite cricket players: a descriptive study','Eur J Sport Sci 2007;7(4):231–237'],
 itn:['International Tennis Federation','International Tennis Number (ITN) On Court Assessment – Assessment Guide','ITF, London, 2004',1],
 vial:['Vial S, Cochrane J, Blazevich AJ, Croft JL','Using the trajectory of the shuttlecock as a measure of performance accuracy in the badminton short serve','Int J Sports Sci Coach 2019;14(1):91–96'],
 belli:['Belli T, Misuta MS, de Moura PPR, et al.','Reproducibility and validity of a stroke effectiveness test in table tennis based on the temporal game structure','Front Psychol 2019;10:427'],
 faber:['Faber IR, Pion J, Teunissen JW, et al.','Does a perceptuomotor skills assessment have added value to detect talent for table tennis in primary school children?','J Sports Sci 2018;36(23):2716–2723'],
 hunt:['Williams BK, Bourdon PC, Graham-Smith P, Sinclair PJ','Validation of the Hunt Squash Accuracy Test used to assess individual shot performance','Mov Sport Sci/Sci Mot 2018;100:13–20'],
 aahperd:['Hopkins DR, Shick J, Plack JJ','Basketball for Boys and Girls: Skills Test Manual','AAHPERD, Reston VA, 1984',1],
 bartlett:['Bartlett J, Smith L, Davis K, Peel J','Development of a valid volleyball skills test battery','J Phys Educ Recreat Dance 1991;62(2):19–21'],
 gabbett:['Gabbett T, Georgieff B','The development of a standardized skill assessment for junior volleyball players','Int J Sports Physiol Perform 2006;1(2):95–107'],
 lidor:['Lidor R, Falk B, Arnon M, et al.','Measurement of talent in team handball: the questionable use of motor and physical tests','J Strength Cond Res 2005;19(2):318–325'],
 sunder:['Sunderland C, Cooke K, Milne H, Nevill ME','The reliability and validity of a field hockey skill test','Int J Sports Med 2006;27(5):395–400'],
 chapman:['Chapman N','Chapman ball control test – field hockey','Res Q Exerc Sport 1982;53:239–242'],
 sjft:['Franchini E, Del Vecchio FB, Sterkowicz S','A Special Judo Fitness Test classificatory table','Arch Budo 2009;5'],
 fskt:['Santos JFS, Franchini E','Is frequency speed of kick test responsive to training? A study with taekwondo athletes','Sport Sci Health 2016'],
 costill:['Costill DL, Kovaleski J, Porter D, et al.','Energy expenditure during front crawl swimming: predicting success in middle-distance events','Int J Sports Med 1985;6(5):266–270'],
 nine:['Robertson SJ, Burnett A, Newton R, Knight P','Development of the Nine-Ball Skills Test to discriminate elite and high-level amateur golfers','J Sports Sci 2012;30(5):431–437'],
 aist:['Robertson SJ, Burnett AF, Newton R','Development and validation of the Approach-Iron Skill Test for use in golf','Eur J Sport Sci 2013;13(6):615–621']};
// builders: name | skill | numbers | equipment | steps separated by "|" | extras (r source, sc extra scoring text, sf safety)
const mk=(ty,n,k,N,mx,u,eq,pro,o)=>Object.assign({ty,n,k,N,mx,u,eq,pro:pro.split('|')},o||{});
const H=(n,k,N,eq,pro,o)=>mk('hit',n,k,N,1,'%',eq,pro,o), P=(n,k,N,mx,eq,pro,o)=>mk('pts',n,k,N,mx,'points',eq,pro,o), L=(n,k,N,u,eq,pro,o)=>mk('low',n,k,N,0,u,eq,pro,o), G=(n,k,N,u,eq,pro,o)=>mk('high',n,k,N,0,u,eq,pro,o), O=(n,k,N,eq,pro,o)=>mk('of',n,k,N,1,'%',eq,pro,o), A=(n,k,mx,eq,pro,o)=>mk('tot',n,k,1,mx,'points',eq,pro,o);
const Z3='3 = centre zone, 2 = middle zone, 1 = outer zone, 0 = miss.';
const T={
swimming:['Body line and head position|Catch and pull|Kick|Breathing and timing|Start|Turn and underwater phase|Finish',[
 mk('si','Stroke Index (25 m)','Stroke efficiency',1,0,'m²/s/stroke','25 m pool, 2 cones, stopwatch','Mark the middle 15 m of the pool so the push-off is not counted.|Swim at race pace in the chosen stroke.|Time the 15 m and count the complete stroke cycles in it.|Enter distance, time and cycles.',{r:'costill',sc:'Stroke index = speed × distance per stroke cycle. Compare only the same stroke and pace.'}),
 L('15 m Start Time','Start',3,'s','Starting block, stopwatch or video, 15 m mark','Take the race start on the signal.|Time from the signal until the head passes 15 m.|Rest fully between trials.',{sf:'Dive starts only at the legal pool depth.'}),
 L('5 m In – 10 m Out Turn','Turn',3,'s','Marks 5 m and 10 m from the wall, video or stopwatch','Swim in at race pace.|Time from the head passing 5 m before the wall to 10 m after it.'),
 L('SWOLF Score (50 m)','Efficiency',2,'score','Pool, stopwatch','Swim 50 m at a steady, repeatable pace.|Add the time in seconds and the number of strokes.'),
 G('Underwater Kick Distance','Underwater phase',3,'m','Pool, tape or lane marks','Push off and stay in streamline with dolphin kick.|Measure where the head breaks the surface.',{sf:'No breath-holding contests. One swimmer at a time, watched by a lifeguard.'})]],
diving:['Approach and hurdle|Take-off|Body position in flight|Rotation control|Line-up|Entry and splash',[
 P('Rip Entry Score','Entry',6,10,'Pool side, 1 m board, judge','Perform 6 front or back line-ups.|Two judges score the entry 0–10 (angle, legs, splash).|Enter the mean for each.'),
 P('Compulsory Dive Score','Dive quality',5,10,'1 m or 3 m board, 2–3 judges','Perform 5 agreed dives, one from each group.|Judge each dive 0–10 by the usual judging rules.|Enter the mean score.'),
 H('Hurdle Landing on Board End','Approach',10,'Springboard, tape line 20 cm from the end','Perform 10 approaches with hurdle and feet-first jump.|Success = both feet land together between the tape and the end of the board.'),
 H('Entry in Target Zone','Distance control',10,'Floating ring or lane rope 1–2 m in front of the board','Perform 10 simple dives.|Success = the entry is inside the 1–2 m zone.',{sf:'Use a soft floating marker, never a hard ring.'})]],
artswim:['Sculling|Eggbeater height|Vertical position|Extension|Music timing|Pattern and spacing',[
 G('Eggbeater Hold, Arms Up','Support',2,'s','Deep water, stopwatch','Hold the eggbeater kick with both arms above the water.|Stop when the shoulders drop below the surface.'),
 G('Vertical Hold','Vertical position',3,'s','Deep water, stopwatch, video','Lift to a double-leg vertical using support scull.|Time while the water line stays at mid-shin or higher.',{sf:'Stop at once if there is dizziness. Never hold the breath to exhaustion.'}),
 L('25 m Head-first Scull','Sculling',2,'s','25 m lane, stopwatch','Travel 25 m on the back with the standard scull, body flat at the surface.|No leg kick.'),
 P('Figure Execution','Figures',4,10,'2–3 judges','Perform 4 agreed figures.|Judge each 0–10 for design and control.|Enter the mean score.'),
 H('Movement on the Count','Timing',16,'Music with 8-counts, video','Perform a 2 × 8-count land drill to music.|Success = the position is reached exactly on the count.')]],
waterpolo:['Eggbeater|Ball control|Passing|Shooting|Body position|Defence',[
 P('Shooting at Goal Zones (5 m)','Shooting',10,3,'Goal with 4 corner targets, 10 balls','Shoot 10 balls from 5 m without a goalkeeper.|Name the corner before every shot.',{sc:'3 = named corner, 2 = other corner, 1 = goal, 0 = miss.'}),
 G('Wall Pass (30 s)','Passing',2,'catches','Wall or rebound net, ball, stopwatch','Stay 3 m from the wall in eggbeater.|Pass and catch with one hand for 30 s.|Count clean catches.'),
 L('Ball Dribble 20 m','Swimming with ball',2,'s','20 m lane, ball','Swim 20 m with the ball between the arms, head up.|Restart if the ball is lost.'),
 G('Eggbeater Jump Reach','Vertical jump in water',3,'cm','Measuring board above the water','From eggbeater, jump and touch as high as possible with one hand.|Measure from the water surface.'),
 H('Goalkeeper Save Rate','Goalkeeping',10,'Goal, shooter, 10 balls','A coach shoots 10 balls from 5 m to mixed corners at training speed.|Success = no goal.')]],
athletics:['Start position|Drive phase|Upright running form|Arm action|Approach rhythm|Take-off or release|Finish',[
 H('Long Jump: Legal Board Hit','Approach accuracy',6,'Runway, take-off board, video','Do 6 full approaches with take-off.|Success = the foot is on the board and does not break the foul line.'),
 G('Long Jump (best of 3)','Jump',3,'m','Pit, tape','Three measured jumps from the full approach.|Record the best legal distance.'),
 G('Shot Put, Standing Throw','Throw',3,'m','Shot of the correct weight, circle, tape','Three standing throws from the power position.|Measure to the inside of the circle.',{sf:'Keep the sector clear. Only one thrower at a time.'}),
 L('Block Start 10 m','Start',3,'s','Blocks, timing gates or video','Start on the signal and sprint 10 m.|Rest 3 min between trials.'),
 L('Relay Baton Exchange (20 m zone)','Relay',3,'s','Baton, 20 m zone, video','Both runners at full speed.|Time the baton through the 20 m zone.|A dropped baton is a missed trial.'),
 H('Hurdle Clearance in 3 Steps','Hurdles',9,'3 hurdles at the correct height and spacing','Run over 3 hurdles, 3 times.|Success = clean clearance with the correct step pattern to the next hurdle.')]],
football:['Passing|First touch|Dribbling|Shooting|Heading|Weaker foot|Scanning before receiving',[
 L('Loughborough Soccer Passing Test (LSPT)','Passing under time',2,'s','12 × 9.5 m grid, 4 benches with coloured targets, cones, stopwatch','Mark the grid with a bench on each side and the passing area in the middle.|The tester calls the colours in a random order, 16 passes in total.|Pass, control the rebound and pass again as fast and as exactly as possible.|Add the penalty seconds for errors to the time.',{r:'ali',sc:'Overall time = time + penalties. Use the penalty list of the source every time.'}),
 P('Shooting at Goal Targets','Shooting',10,5,'Full-size goal divided into zones, 10 balls, cones at 16.5 m','Control a pass and shoot within two touches from 16.5 m.|Shoot 5 with each foot.',{r:'ali',sc:'5 = top or bottom corners, 3 = beside the corners, 1 = middle, 0 = miss. A simplified form of the published shooting test, so do not compare with its values.'}),
 L('Slalom Dribble 20 m','Dribbling',3,'s','20 m lane, 7 cones, ball, stopwatch','Place 7 cones along 20 m.|Dribble around every cone in order as fast as possible.|A missed cone makes the trial invalid.',{r:'russell',sc:'Best valid time.'}),
 P('Long Pass Accuracy (30 m)','Long passing',10,3,'3 rings on the ground: 3, 6 and 9 m across; 10 balls','Pass 10 balls through the air to the centre from 30 m.|The first bounce counts.',{sc:Z3}),
 G('Juggling (feet and thighs)','Ball feel',2,'touches','Ball','Keep the ball in the air without hands.|Stop at 100 touches or when the ball falls.'),
 H('First Touch into the Gate','Control',10,'Ball, 2 m wide gates left and right','A partner plays 10 firm passes from 10 m and calls left or right.|Success = the first touch goes through the called gate.')]],
cricket:['Stance and grip|Front-foot play|Back-foot play|Bowling run-up and action|Bowling follow-through|Catching|Ground fielding and throw',[
 P('Bowling Line and Length','Bowling',12,4,'Pitch, target zones marked with powder or tape, video','Mark a good-length zone on and just outside off stump.|Bowl 2 overs at match pace.|Score where the ball pitches and passes.',{r:'phillips',sc:'4 = good length and line, 2 = good length or good line only, 1 = on the pitch, 0 = wide or no-ball. A coaching score: the published test measures the distance from the target point.'}),
 G('Bowling Speed','Bowling',6,'km/h','Radar gun or speed app','Bowl 6 balls at maximum effort after a full warm-up.|Hold the radar in line with the ball.',{sf:'Count these balls in the bowling workload, above all for bowlers under 19.'}),
 P('Throwing at the Stumps (20 m)','Throwing accuracy',10,3,'1 set of stumps, 10 balls','Pick up a rolling ball and throw overarm at one stump set from 20 m.',{r:'freeston',sc:'3 = direct hit, 2 = within 30 cm, 1 = keeper can reach without moving, 0 = other. A coaching score.'}),
 P('Batting Shot Placement','Batting',12,3,'Net or ground, gaps marked with cones, thrower or machine','Face 12 balls of the same speed and length.|The coach calls the target gap before the ball.',{sc:'3 = through the called gap along the ground, 2 = correct shot but not the gap, 1 = contact, 0 = miss or edge.'}),
 H('High and Flat Catching','Catching',12,'12 balls, bat or catching machine','6 high catches and 6 flat catches from 20–25 m.|Success = a clean catch.'),
 L('Pick-up and Throw (3 balls)','Fielding speed',2,'s','3 balls at 10 m, stumps, stopwatch','Sprint to each ball, pick up and throw to the keeper, return to the mark.|Time until the third ball reaches the keeper.')]],
tennis:['Grip and ready position|Forehand|Backhand|Serve|Volley|Footwork|Consistency',[
 A('ITN Groundstroke Depth','Groundstrokes',90,'Tennis court marked by the ITN guide, 10 balls, feeder','Hit 10 alternate forehand and backhand groundstrokes from a feed.|Score the first bounce by depth and the second bounce for power, by the ITN guide.',{r:'itn'}),
 A('ITN Volley Depth','Volley',72,'Marked court, 8 balls, feeder','Hit 8 alternate forehand and backhand volleys.|Score depth and power by the ITN guide.',{r:'itn'}),
 A('ITN Groundstroke Accuracy','Accuracy',84,'Marked court, 12 balls, feeder','Hit 6 balls down the line and 6 cross court, alternating sides.|Score accuracy and power by the ITN guide.',{r:'itn'}),
 A('ITN Serve','Serve',108,'Marked court, balls','Serve 12 points: 3 to each target area, wide and centre on both sides.|Score by the ITN guide.',{r:'itn'}),
 G('Rally Consistency','Consistency',2,'shots','Court, partner of similar level','Rally cross court behind the service line.|Count shots in a row in the singles court, up to 50.')]],
badminton:['Grip|Footwork and base position|Serve|Clear|Drop|Smash|Net play',[
 P('Short Serve Accuracy','Serve',12,5,'Court, rope 50 cm above the net, target arcs at the T','Serve 12 short serves between the net and the rope.|Six from each side.',{r:'vial',sc:'5–1 = arcs from the front service line corner outwards, 0 = out, or over the rope. Height over the net matters as much as the landing point (see the source).'}),
 P('Long Serve / Clear Depth','Clear',12,4,'Court, 4 zones of 40 cm from the back line','Clear 12 shuttles from a high feed to the back court.',{sc:'4 = zone nearest the back line, then 3, 2, 1; 0 = out or short.'}),
 P('Smash Placement','Smash',10,3,'Court, target zones along both side lines','Smash 10 high feeds, 5 down the line and 5 cross court.',{sc:'3 = steep and in the target zone, 2 = in the target zone, 1 = in, 0 = out or net.'}),
 P('Drop Shot Accuracy','Drop',10,3,'Court, zone up to the front service line','Play 10 drops from the back court.',{sc:'3 = lands within 1 m of the net, 2 = before the service line, 1 = in, 0 = net or out.'}),
 G('Wall Volley (30 s)','Racket speed',2,'hits','Smooth wall, line 1.5 m high, line 2 m from the wall','Volley the shuttle against the wall above the line for 30 s.|Stay behind the floor line.')]],
tabletennis:['Grip|Ready position and footwork|Serve|Receive|Forehand topspin|Backhand|Change of placement',[
 P('Stroke Placement (robot or multiball)','Forehand and backhand',20,3,'Table, robot or multiball feed, paper targets in the corners','Receive 20 balls at a fixed frequency, alternating forehand and backhand.|Aim at the called corner.',{r:'belli',sc:'3 = target, 2 = correct half, 1 = on the table, 0 = error. A coaching score; the published test also measures ball speed.'}),
 P('Serve Placement','Serve',12,3,'Table with 3 target areas','4 short, 4 half-long and 4 long serves to the called area.',{sc:'3 = in the called area, 2 = correct length, 1 = legal serve, 0 = fault.'}),
 G('Rally Consistency','Consistency',2,'hits','Table, partner','Count forehand-to-forehand contacts in a row, up to 100.'),
 G('Backboard Rally (30 s)','Ball control',2,'hits','Table with one half folded up, stopwatch','Rally against the raised half for 30 s.|The ball must bounce once on the table.'),
 G('Eye–Hand Wall Throw (30 s)','Eye–hand coordination',2,'catches','Wall, table tennis ball, line 2 m from the wall','Throw the ball at the wall with one hand and catch it with the other.|Count correct catches in 30 s.',{r:'faber',sc:'Based on the eye–hand task of the published assessment.'})]],
squash:['Grip and swing|Return to the T|Drive length|Volley|Drop|Boast|Serve and return',[
 O('Hunt Squash Accuracy Test (HSAT)','Shot accuracy',375,'Court with the target areas of the HSAT, feeder','Hit the 13 types of shots on forehand and backhand by the published order.|Count the balls that land in the target area.',{r:'hunt',sc:'Success rate over 375 shots. Follow the source for order and targets.'}),
 P('Drive Length','Drive',20,3,'Court, target behind the service box','10 forehand and 10 backhand straight drives from self feed.',{sc:'3 = target, second bounce near the back wall; 2 = behind the service box; 1 = in; 0 = out or tin.'}),
 H('Volley in a Row to the Service Box','Volley',20,'Court','Volley 20 balls above the service line.|Success = the ball stays above the line and is volleyed again.'),
 P('Drop Shot Accuracy','Drop',10,3,'Court, 50 cm and 1 m squares in the front corners','10 drops from a feed, 5 on each side.',{sc:'3 = 50 cm square, 2 = 1 m square, 1 = in, 0 = tin or out.'}),
 L('Ghosting 6 Corners','Court movement',2,'s','6 cones, stopwatch','From the T move to each of the 6 corners with a shadow shot, and back to the T.')]],
basketball:['Shooting form|Ball handling, right and left|Passing|Lay-up, right and left|Defensive stance|Rebounding|Footwork',[
 A('Speed Spot Shooting (60 s)','Shooting',60,'Basket, 5 floor spots, ball, stopwatch','Shoot from the 5 marked spots, rebound and dribble to another spot.|Use every spot at least once; 4 lay-ups at most and never two in a row.|Two trials of 60 s; enter the better one.',{r:'aahperd',sc:'2 points for a basket, 1 point for hitting the rim from above.',open:1}),
 L('Control Dribble Course','Dribbling',2,'s','6 cones, ball, stopwatch','Dribble around the cones with the outside hand as fast as possible.|One trial with the right and one with the left hand first.',{r:'aahperd'}),
 G('Wall Passing (30 s)','Passing',2,'passes','Wall with 6 squares, line 2.4 m away, ball','Chest-pass to each square in turn, moving sideways.|Count passes that hit the square in 30 s.',{r:'aahperd'}),
 H('Free Throws','Shooting',20,'Basket, ball','Shoot 20 free throws in sets of 2, leaving the line between sets.'),
 H('Three-Point Shooting','Shooting',25,'Basket, 5 ball racks or a passer','5 shots from each of 5 spots behind the line.'),
 G('Mikan Drill (60 s)','Finishing',1,'baskets','Basket, ball, stopwatch','Alternate right- and left-hand lay-ups under the basket without letting the ball drop.|Count baskets in 60 s.')]],
volleyball:['Serve|Forearm pass|Setting|Spike approach|Arm swing|Block|Dig and floor defence',[
 P('Serve to Zones','Serve',10,4,'Court with target zones, 10 balls','Serve 10 balls overarm to the named zone.',{r:'bartlett',sc:'4 = named zone, 3 = back third, 2 = other parts, 1 = touches the net and goes in, 0 = fault. Zones by the coach; keep them the same each time.'}),
 P('Forearm Pass to Target','Reception',10,3,'Court, 3 m target circle at the net, server','Receive 10 easy serves and pass to the target.',{r:'gabbett',sc:'3 = target, setter does not move; 2 = one step; 1 = playable; 0 = error. A coaching score.'}),
 P('Setting Accuracy','Setting',10,3,'Hoop or rope target 3 m high near the antenna','Set 10 balls from a toss to the target.',{r:'gabbett',sc:'3 = through the target, 2 = touches it, 1 = hittable, 0 = error. A coaching score.'}),
 P('Spike Placement','Spike',10,3,'Court, line and cross zones, setter','Spike 10 sets, 5 line and 5 cross court.',{r:'gabbett',sc:'3 = in the called zone, 2 = in, 1 = over the net but out, 0 = net or miss. A coaching score.'}),
 G('Wall Volley (30 s)','Overhead pass',2,'contacts','Wall, line 3 m high, ball','Volley above the line for 30 s from 1.5 m.')]],
handball:['Catching and passing|Jump throw|Standing throw|Dribbling|Feints|Defence footwork|Goalkeeper position',[
 L('Slalom Dribble 30 m','Dribbling',2,'s','30 m lane, 10 cones, ball, stopwatch','Dribble around the cones as fast as possible.|A lost ball makes the trial invalid.',{r:'lidor',sc:'Based on the slalom dribble of the source; use your own fixed spacing.'}),
 P('Jump Throw Accuracy (9 m)','Shooting',10,3,'Goal with 4 corner targets 50 × 50 cm, 10 balls','10 jump throws from 9 m after 3 steps.|Name the corner before the throw.',{sc:'3 = named corner, 2 = other corner, 1 = goal, 0 = miss.'}),
 G('Throwing Speed','Shooting',3,'km/h','Radar gun, goal','3 maximum throws from 7 m, standing.|Only throws into the goal count.'),
 G('Wall Pass (30 s)','Passing',2,'catches','Wall, line 3 m away, ball','Pass and catch against the wall for 30 s.'),
 H('7 m Throws','Shooting',10,'Goal, goalkeeper','10 penalty throws against a goalkeeper.')]],
hockey:['Grip and body position|Push pass|Hit or slap|Trapping|Dribbling and 3D skills|Drag flick or penalty corner|Tackling',[
 L('Field Hockey Skill Test (dribble, pass, shoot)','Combined skill',2,'s','Pitch course, cones, rebound boards, goal targets, balls, stopwatch','Dribble around the cones, pass against the board on the called side, collect the ball and shoot at the called target.|Repeat the course by the published layout.|Record the overall time with penalties.',{r:'sunder',sc:'Follow the source for layout and penalties.'}),
 G('Chapman Ball Control (15 s)','Stick control',3,'taps','Circle of 22.9 cm across, stick, ball, stopwatch','Tap the ball in and out of the small circle as often as possible in 15 s.|Count legal taps.',{r:'chapman'}),
 P('Push Pass Accuracy (15 m)','Passing',10,3,'3 gates one inside the other: 1, 2 and 3 m wide','Push 10 balls from 15 m, alternating forehand and reverse receiving.',{sc:'3 = 1 m gate, 2 = 2 m gate, 1 = 3 m gate, 0 = miss.'}),
 P('Shooting at Goal','Shooting',10,3,'Goal with corner targets, 10 balls','10 shots from the top of the circle after one touch.',{sc:'3 = named corner, 2 = other corner, 1 = goal, 0 = miss.'}),
 H('Trap and Control','Receiving',10,'Balls, 1 m square','A partner hits 10 firm balls from 15 m.|Success = the ball stays inside 1 m after the first touch.')]],
rugby:['Catch|Pass left|Pass right|Tackle technique|Ruck body position|Kicking|Evasion',[
 P('Running Pass Accuracy','Passing',12,3,'3 rings one inside the other at chest height, 7 m away','Run and pass on the move, 6 to the left and 6 to the right.',{sc:Z3}),
 H('High Ball Catch','Catching',10,'Ball, kicker','Catch 10 high kicks while moving to the ball.|Success = a clean catch in the air.'),
 P('Kick to Touch / Grid Kick','Kicking',8,3,'Ball, 5 m and 10 m grids at 30 m','8 punts to the grid.',{sc:'3 = 5 m grid, 2 = 10 m grid, 1 = correct side, 0 = other.'}),
 P('Tackle Technique (pad or 1 v 1 walk)','Tackling',6,5,'Tackle bag, video','3 tackles on each shoulder.|Score 1 point each: head safe, eyes up, foot close, shoulder contact, leg drive and arms wrap.',{sf:'Trained players only. Stop after any head contact and follow the concussion rules.'}),
 L('Pick-up and Pass Shuttle','Ball skills',2,'s','4 balls at 5 m spacing, stopwatch','Sprint, pick up each ball and pass it 5 m to the partner, 4 balls.')]],
flagfootball:['Throwing motion|Catching|Route running|Flag pulling|Ball security|Footwork',[
 P('Quarterback Accuracy (10, 15, 20 yd)','Throwing',12,3,'Net with rings or a receiver, footballs','4 throws at each distance.',{sc:Z3}),
 H('Route Catching','Catching',12,'Football, thrower, cones','Run slant, out and go routes, 4 each.|Success = a catch with both feet in bounds.'),
 H('Flag Pull 1 v 1','Defence',10,'5 × 10 m lane, flag belts','Defend 10 runs in the lane.|Success = the flag is pulled before the end line.'),
 G('Longest Accurate Throw','Throwing',3,'m','Football, tape, 3 m lane','Throw as far as possible inside the lane.|Throws outside the lane do not count.')]],
lacrosse:['Cradling|Passing right|Passing left|Catching|Ground ball|Shooting|Defensive footwork',[
 G('Wall Ball (30 s)','Passing and catching',2,'catches','Wall, line 5 m away, ball','Throw and catch with the strong hand for 30 s; second trial with the weak hand.'),
 P('Shooting at Corners','Shooting',10,3,'Goal with 4 corner targets, 10 balls','10 shots on the run from 10 m.',{sc:'3 = named corner, 2 = other corner, 1 = goal, 0 = miss.',sf:'Nobody stands behind or beside the goal.'}),
 L('Ground Ball Shuttle','Ground balls',2,'s','5 balls at 5 m spacing, stopwatch','Scoop each ball while running and drop it in the box.'),
 H('Pass to a Moving Partner','Passing',12,'Ball, partner','6 passes with each hand to a partner running at 15 m.|Success = a catch without breaking stride.')]],
baseball:['Throwing mechanics|Pitching|Fielding ground balls|Catching fly balls|Batting contact|Base running',[
 P('Pitching Accuracy','Pitching',15,3,'Strike-zone net with 9 fields, regulation distance','Throw 15 pitches to the called field.',{sc:'3 = called field, 2 = neighbouring field, 1 = strike zone, 0 = ball.',sf:'Count these pitches in the pitch limit for the age.'}),
 P('Batting off the Tee / Soft Toss','Batting',10,3,'Tee or toss, field zones','10 balls to the called third of the field.',{sc:'3 = line drive to the called side, 2 = fair ball to the called side, 1 = fair ball, 0 = foul or miss.'}),
 H('Ground Ball and Throw to First','Fielding',10,'Glove, first-base target','Field 10 ground balls left, right and centre and throw to first base.|Success = clean pick-up and accurate throw.'),
 H('Fly Ball Catch','Catching',10,'Glove, balls','Catch 10 fly balls while moving in different directions.'),
 G('Throwing Speed','Throwing',3,'km/h','Radar gun','3 maximum throws after a full warm-up.')]],
boxing:['Guard and stance|Jab|Cross|Hooks and uppercuts|Defence: slip, block, roll|Footwork|Combinations',[
 G('Punches in 10 s (bag)','Hand speed',3,'punches','Heavy bag, gloves, wraps, video or counter','Punch straight 1–2 as fast as possible for 10 s with full extension.|Count clean punches from the video.'),
 H('Pad Combination Accuracy','Accuracy',20,'Focus mitts, coach','The coach calls 20 punches at random.|Success = the correct punch on the centre of the pad with the guard back.'),
 H('Slip and Counter','Defence',12,'Focus mitts or slow partner jab','React to 12 jabs at controlled speed.|Success = the head is off the line and a counter lands.',{sf:'Controlled speed, gloves and mouth guard. No head contact.'}),
 P('Shadow Boxing Round (technique)','Technique',4,5,'Ring, timer, 2 judges','One round of 2 min.|Score 1–5: guard, footwork, variety, balance.')]],
judo:['Grip fighting|Posture and balance|Breaking balance (kuzushi)|Entry (tsukuri)|Throw (kake)|Groundwork transition|Break-fall',[
 mk('sjft','Special Judo Fitness Test (SJFT)','Throwing under fatigue',1,0,'index','2 partners of similar mass 6 m apart, heart-rate monitor, stopwatch','Stand in the middle, 3 m from each partner.|On the signal run and throw each partner in turn with ippon-seoi-nage.|Three periods: A 15 s, B 30 s, C 30 s, with 10 s rest between them.|Record the throws, the heart rate at the end and 1 min later.',{r:'sjft',sc:'Index = (final HR + HR after 1 min) ÷ total throws. Lower is better.'}),
 G('Uchi-komi in 30 s','Entry speed',2,'entries','Partner, stopwatch','Repeat full entries of the favourite throw for 30 s.|Count only complete entries.'),
 H('Throw Success against Resistance','Throwing',10,'Partner of the same weight, mat','10 attacks in 3 min against 50 % resistance.|Success = a controlled throw to the side or back.'),
 P('Nage-waza Technique Score','Technique',5,5,'Mat, 2 judges','Show 5 throws of different groups.|Score 1–5: kuzushi, tsukuri, kake, control, landing.'),
 H('Groundwork Escape (20 s)','Newaza',6,'Partner, mat, stopwatch','Start in 6 different hold-downs.|Success = escape within 20 s.')]],
wrestling:['Stance and motion|Level change|Penetration step|Single- and double-leg finish|Sprawl|Par terre defence|Hand fighting',[
 G('Penetration Shots in 30 s','Attack speed',2,'shots','Mat, 10 m line, stopwatch','Repeat level change, penetration step and recovery for 30 s.|Count complete shots.'),
 H('Takedown Success','Takedown',10,'Partner of the same weight, mat','10 attacks from neutral against 50 % resistance.|Success = control within 5 s.'),
 G('Sprawls in 30 s','Defence speed',2,'sprawls','Mat, stopwatch','On every signal sprawl with the hips to the mat and return to the stance.'),
 H('Par Terre Escape (15 s)','Groundwork',6,'Partner, mat','Start from the bottom position 6 times.|Success = an escape or reversal within 15 s.'),
 G('Dummy Throws in 60 s','Throwing endurance',1,'throws','Dummy of about half the body mass','Lift and throw the dummy as often as possible in 60 s with good technique.',{sf:'Stop when the back rounds.'})]],
taekwondo:['Stance and distance|Roundhouse kick (bandal-chagi)|Head kick|Turning kicks|Footwork|Clinch and push kick|Defence and counter',[
 G('Frequency Speed of Kick Test (10 s)','Kick speed',2,'kicks','Dummy or bag with a body protector, video, stopwatch','Start in the fighting stance in front of the target.|Kick bandal-chagi with alternate legs as fast as possible for 10 s.|Count the kicks on the target.',{r:'fskt'}),
 A('FSKT Multiple (5 × 10 s, 10 s rest)','Kick endurance',150,'As the FSKT','Five sets of 10 s with 10 s rest between sets.|Enter the total number of kicks.',{r:'fskt',u:'kicks',open:1,sc:'Note the kicks of set 1 and set 5 to see the drop.'}),
 H('Reaction Kick on Signal','Reaction and accuracy',12,'2 paddles, coach','The coach shows a left, right, high or low paddle at random.|Success = the correct kick on the paddle within 1 s.'),
 P('Head Kick Control','Head kick',10,3,'Paddle at head height','5 kicks with each leg.',{sc:'3 = clean, balanced and back to guard; 2 = clean; 1 = touch; 0 = miss.'})]],
fencing:['On-guard position|Advance and retreat|Lunge|Parry and riposte|Point or blade control|Distance|Timing',[
 P('Lunge Target Accuracy','Point control',15,3,'Wall target with rings of 5, 10 and 15 cm, own weapon','15 lunges from the correct distance.',{sc:Z3}),
 L('Advance–Retreat Shuttle (4 × 5 m)','Footwork',2,'s','5 m lane, stopwatch','Move forward and backward in the on-guard position, 4 lengths.|Feet must not cross.'),
 H('Parry–Riposte on Call','Defence',12,'Coach with weapon, full protection','The coach attacks 12 times in different lines.|Success = correct parry and a hit with the riposte.',{sf:'Mask, jacket and glove at all times.'}),
 H('Reaction Lunge to a Light','Reaction',10,'Light target or coach signal, video','Lunge on the signal.|Success = a hit within 0.8 s on the video.')]],
weightlifting:['Start position|First pull|Transition and second pull|Turnover|Receiving position|Recovery|Jerk dip and drive',[
 H('Snatch Make Rate at 80 %','Snatch',6,'Platform, bar, plates','6 single lifts at 80 % of the best snatch, 2 min rest.|Success = three white lights by the usual rules.',{sf:'Coach present, clear platform, safe miss practised first.'}),
 H('Clean and Jerk Make Rate at 80 %','Clean and jerk',6,'Platform, bar, plates','6 single lifts at 80 % of the best clean and jerk, 2–3 min rest.|Success = a legal lift.',{sf:'Coach present, clear platform.'}),
 G('Best Snatch of the Day','Snatch',1,'kg','Platform, bar, plates','Build up in 5–7 lifts to the best technical single.'),
 G('Best Clean and Jerk of the Day','Clean and jerk',1,'kg','Platform, bar, plates','Build up in 5–7 lifts to the best technical single.'),
 L('Bar Loop: Horizontal Distance','Bar path',3,'cm','Side video, bar-path app','Film 3 snatches at 80 %.|Measure the largest forward distance of the bar from the start line.')]],
gymnastics:['Body tension|Handstand|Cartwheel and round-off|Forward and backward roll|Leaps and split|Landing|Rhythm and expression',[
 G('Handstand Hold','Balance',3,'s','Mat, stopwatch','Kick up and hold a straight handstand.|Time until a hand moves or the feet come down.'),
 H('Stuck Landing','Landing',10,'Box 60–90 cm, landing mat','Jump down with a stretched body and land.|Success = no step and 2 s still.'),
 P('Basic Floor Series','Floor',4,10,'Mat, 2 judges','Show 4 agreed series.|Score each 0–10 with the usual deductions.'),
 G('L-sit Hold','Support strength',2,'s','Parallel bars or blocks','Hold with straight legs at hip height.'),
 H('Balance Beam Walk and Turn','Beam',10,'Low beam, mats','10 elements: walk, turn, jump, scale.|Success = no fall and no large wobble.')]],
climbing:['Footwork precision|Body position and hips|Grip choice|Dynamic movement|Route reading|Clipping|Rest positions',[
 H('Boulder Tops in 5 Problems','Bouldering',5,'5 new problems at the level of the climber, crash pads','4 min for each problem.|Success = top reached with control.',{sf:'Spotter and clear landing zone.'}),
 H('Silent Feet','Footwork',20,'Easy traverse','Place the feet 20 times.|Success = no sound and no second adjustment.'),
 L('Speed Route','Speed climbing',2,'s','15 m speed wall or fixed route, auto-belay, timer','Climb the same route as fast as possible.',{sf:'Check the harness and auto-belay before every run.'}),
 G('Highest Hold on Lead','Lead',1,'hold no.','Lead route, belayer','One on-sight attempt.|Record the number of the last controlled hold.'),
 P('Route Reading','Route reading',5,4,'New route, video','Explain the sequence from the ground, then climb.',{sc:'1 point each for the correct hand sequence, feet, rest and clip or crux, on 5 sections.'})]],
cycling:['Pedalling smoothness|Cornering line|Braking|Bunch riding|Climbing in and out of the saddle|Starts and sprint|Bike handling',[
 L('Slalom 10 Cones','Bike handling',3,'s','10 cones at 2 m spacing, closed area','Ride the slalom as fast as possible.|A touched cone adds 1 s.',{sf:'Helmet, closed area.'}),
 G('Track Stand','Balance',3,'s','Flat closed area','Stand still on the bike with the feet on the pedals.'),
 L('Emergency Braking Distance','Braking',3,'m','Closed road, tape, speed 25 km/h','Brake from the line with both brakes.|Measure the distance to the stop.',{sf:'Dry surface, helmet, one rider at a time.'}),
 H('Bottle Pick-up','Handling',10,'Bottle on a stand at hip height, then on the ground','Pick up the bottle while riding slowly, 5 right and 5 left.'),
 L('Standing Start 200 m','Start',2,'s','200 m closed road or track, stopwatch','From a standing start sprint 200 m.')]],
triathlon:['Open-water sighting|Swim to bike transition|Mount and dismount|Aero position|Bike to run transition|Running form off the bike',[
 L('T1 Swim–Bike Transition','Transition',2,'s','Transition rack, bike, helmet','Run 20 m, take off cap and goggles, put on the helmet, run with the bike 20 m and mount after the line.'),
 L('T2 Bike–Run Transition','Transition',2,'s','Transition rack, running shoes','Dismount before the line, rack the bike, change shoes and run 20 m.'),
 H('Straight Swim with Sighting','Open water',10,'Pool lane without line view or safe open water, buoy','Swim 10 × 25 m with sighting every 6–8 strokes.|Success = the swimmer stays inside a 2 m corridor.',{sf:'Open water only with a safety boat or kayak.'}),
 H('Flying Mount and Dismount','Bike handling',10,'Closed area, helmet','5 mounts and 5 dismounts while moving.|Success = smooth and behind the line.')]],
pentathlon:['Fencing on-guard and attack|Swimming technique|Obstacle technique|Laser pistol hold and trigger|Laser-run rhythm',[
 L('Laser Shooting: 5 Hits','Shooting',4,'s','Laser pistol, target at 10 m, timer','Shoot until 5 hits, 50 s at most.|Record the time of every series.'),
 L('Laser-Run Combination','Laser-run',1,'s','600 m course, laser target','Run 600 m, shoot 5 hits, twice.|Record the total time.'),
 L('Obstacle Course Run','Obstacle',2,'s','Approved obstacle rig, mats, timer','Complete the course by the current competition rules.',{sf:'Only with a trained coach and crash mats.'}),
 H('Fencing: One-Touch Bouts','Fencing',10,'Épée, scoring box, full protection','10 one-touch bouts against partners of a similar level.')]],
rowing:['Catch|Leg drive|Body swing|Finish|Recovery and ratio|Blade work|Synchrony',[
 L('Stroke Rate Control on the Ergometer','Rate control',3,'spm error','Rowing ergometer','Row 1 min each at 18, 24 and 30 strokes per minute without looking at the rate.|Record the mean difference from the target.'),
 G('Distance per Stroke (rate 20)','Efficiency',2,'m','Ergometer or boat with GPS','Row 2 min at rate 20 with firm pressure.|Divide the distance by the number of strokes.'),
 H('Clean Catches','Blade work',20,'Boat, coach boat, video','Film 20 strokes at rate 20.|Success = the blade is covered at once, without back-splash or a miss.'),
 G('Balance: Blades off the Water','Boat balance',5,'s','Boat, stopwatch','Glide with all blades off the water after the finish.',{sf:'Life jackets where required and a safety launch.'})]],
canoe:['Paddle grip and posture|Catch|Trunk rotation|Exit|Steering|Edging|Turning strokes',[
 L('200 m Sprint','Speed',2,'s','Marked 200 m, stopwatch or GPS','Standing start, 200 m at maximum effort.',{sf:'Buoyancy aid and safety boat.'}),
 G('Distance per Stroke','Efficiency',2,'m','GPS, 100 m marks, video','Paddle 100 m at a fixed rate.|Divide 100 by the number of strokes.'),
 L('Figure-8 Turn around 2 Buoys','Turning',2,'s','2 buoys 15 m apart, stopwatch','Paddle a complete figure 8.|A touched buoy adds 2 s.'),
 H('Slalom Gates Clean','Slalom',12,'12 gates on flat or moving water','Paddle through 12 gates.|Success = no touch.'),
 H('Roll or Self-rescue','Safety skill',5,'Warm calm water, instructor','5 rolls or self-rescues.|Success = upright within 15 s.',{sf:'Instructor beside the boat.'})]],
sailing:['Sail trim|Hiking or trapeze|Tacking|Gybing|Start timing|Mark rounding|Reading wind shifts',[
 L('10 Tacks','Boat handling',2,'s','Boat, 2 buoys, stopwatch','Sail upwind and make 10 tacks on the whistle.|Time from the first to the last tack.',{sf:'Buoyancy aid and safety boat.'}),
 L('Start Line Timing Error','Starts',5,'s','Start line of 2 buoys, countdown signal','5 starts with a 3 min countdown.|Record the seconds behind the signal. Too early is a missed trial.'),
 L('360° Penalty Turn','Boat handling',3,'s','Boat, stopwatch','Make one complete turn with one tack and one gybe.'),
 P('Mark Rounding','Mark rounding',6,3,'Buoy, video','6 roundings.',{sc:'3 = wide in, close out, good trim; 2 = one error; 1 = two errors; 0 = touches the mark.'})]],
surfing:['Paddling|Pop-up|Stance|Bottom turn|Top turn or cutback|Wave choice|Wipe-out safety',[
 L('Pop-up Time (land)','Pop-up',5,'s','Board or mat, video','Lie flat with the hands beside the chest and pop up to the stance.|Take the time from the video.'),
 H('Pop-up on Waves','Pop-up',10,'Suitable waves, coach, leash','10 caught waves.|Success = standing with control for 3 s or more.',{sf:'Only in conditions that fit the surfer; lifeguard or coach in view.'}),
 P('Best Waves Score','Wave riding',4,10,'2 judges on the beach','Judge 4 waves 0–10 for control, difficulty and flow.'),
 L('Paddle Sprint 50 m','Paddling',2,'s','Flat water, board, 2 buoys','Sprint 50 m lying on the board.')]],
skateboarding:['Stance and push|Ollie|Kickturn|Grind or slide|Ramp transition|Landing|Fall technique',[
 H('Ollie Make Rate','Ollie',10,'Flat ground, helmet and pads','10 rolling ollies.|Success = all wheels leave the ground and the rider rolls away.'),
 G('Ollie Height','Ollie',3,'cm','Adjustable bar','Jump over the bar; raise it 5 cm after each success.|Three misses at one height end the test.',{sf:'Bar must fall easily. Helmet and pads.'}),
 H('Trick List of 10','Tricks',10,'Park or street spot','Choose 10 tricks before the test, 2 tries for each.|Success = landed and rolled away.'),
 L('Slalom 10 Cones','Board control',3,'s','10 cones at 1.5 m spacing','Ride the slalom without pushing after the start.|A touched cone adds 1 s.')]],
breaking:['Toprock|Footwork|Power moves|Freezes|Transitions|Musicality|Originality',[
 G('Freeze Hold','Freezes',3,'s','Floor, stopwatch','Hold the chosen freeze without moving.'),
 G('Continuous Windmills','Power moves',3,'turns','Smooth floor, pads if needed','Count complete turns without a stop.'),
 P('Judged Set','Performance',5,10,'Music, 2–3 judges','One set of 45–60 s.|Score 0–10: technique, vocabulary, execution, musicality, originality.'),
 H('6-Step on the Beat','Footwork and timing',12,'Music, video','12 rounds of 6-step to the music.|Success = the round ends on the beat.')]],
archery:['Stance|Nocking and grip|Draw|Anchor|Aim and expansion|Release|Follow-through',[
 A('Ranking Half-Round (36 arrows)','Score',360,'Regulation target at the distance of the class, 36 arrows','6 ends of 6 arrows, 4 min for each end.|Add all arrow values.',{sf:'Range rules: nobody in front of the shooting line.'}),
 L('Group Size (6 arrows)','Consistency',3,'cm','Target at 18 m, tape','Shoot 6 arrows with the same aim.|Measure the largest distance between two arrows, centre to centre.'),
 H('Hold at Full Draw 6 s, Then Hit Gold','Stability',6,'Target at 18 m, stopwatch','Hold for 6 s and then release.|Success = steady hold and an arrow in the gold.'),
 L('Release Rhythm Spread','Rhythm',1,'s','Video or stopwatch','Time 6 arrows from raising the bow to the release.|Enter the slowest minus the fastest.')]],
shooting:['Stance or position|Grip|Breathing|Sight picture|Trigger control|Follow-through|Safety handling',[
 A('30-Shot Score','Score',300,'10 m air rifle or pistol range, official targets','30 shots after free sighting shots, by the usual time.|Add the ring values.',{sf:'Range officer present. Muzzle always in a safe direction.'}),
 L('Group Size (5 shots)','Consistency',4,'mm','10 m range, target, calliper','5 shots with the same aim.|Measure the centre-to-centre distance of the widest shots.',{sf:'Range officer present.'}),
 H('Dry-fire Trigger Control','Trigger',20,'Unloaded and checked gun, front sight or laser trainer','20 dry shots.|Success = the sight does not move when the trigger breaks.',{sf:'Two people check that the gun is unloaded.'}),
 G('Steady Hold','Hold',3,'s','Laser trainer or electronic system, or a paper circle','Hold the aim inside the 8-ring area.|Record the longest time without leaving it.')]],
golf:['Grip|Posture and alignment|Backswing|Impact|Chipping|Putting|Bunker play',[
 L('Nine-Ball Skills Test (mean error)','Ball flight control',1,'% error','Range with targets, launch monitor or laser range finder','Hit 9 shots: straight, fade and draw, each with normal, high and low flight.|Measure the distance from the target and divide by the shot distance × 100.|Enter the mean of the 9 shots.',{r:'nine',sc:'Mean percent error index. The published score also uses the shot height.'}),
 L('Approach-Iron Skill Test (mean error)','Approach shots',1,'m','Range with 9 targets, launch monitor','Hit 27 shots: 3 at each of 9 distances in random order.|Enter the mean distance from the target.',{r:'aist',sc:'Mean error in metres. The published test uses its own score table.'}),
 H('Putting 2 m','Putting',20,'Flat green, 4 spots around the hole','5 putts from each of 4 spots at 2 m.'),
 P('Chipping to the Circle','Chipping',10,3,'Circles of 1, 2 and 3 m around the hole','10 chips from 15 m.',{sc:'3 = 1 m, 2 = 2 m, 1 = 3 m, 0 = outside.'}),
 H('Fairway Hit with the Driver','Driving',10,'Range, 30 m wide lane','10 drives.|Success = the ball stops inside the lane.')]],
equestrian:['Seat and balance|Leg position|Hands and contact|Rhythm|Transitions|Accuracy of figures|Jumping position',[
 P('Dressage Figures','Accuracy',10,10,'Arena 20 × 40 m, judge','Ride 10 agreed movements.|Judge each 0–10.',{sf:'Helmet and a suitable horse.'}),
 H('Transitions at the Letter','Control',12,'Arena with letters','Ride 12 transitions.|Success = the transition happens as the body passes the letter, without resistance.'),
 H('Correct Take-off Distance','Jumping',8,'Single fence, ground pole, video','8 jumps over a low fence.|Success = a regular canter and a good take-off point.',{sf:'Trainer present, height below the usual competition level.'}),
 G('Sitting Trot without Stirrups','Seat',2,'s','Lunge line, trainer','Hold a quiet, balanced seat.|Stop when the rider holds on or bounces.',{sf:'On the lunge with a trainer.'})]],
kabaddi:['Raiding stance and cant|Toe touch|Hand touch|Side kick and back kick|Dubki and escape|Ankle hold|Chain tackle and block',[
 H('Raid Success','Raiding',10,'Kabaddi mat, 4–7 defenders','10 raids of 30 s against the same defence.|Success = a touch or bonus point and a safe return.'),
 L('Bonus Line Touch and Return','Raiding speed',3,'s','Mat, stopwatch','From the mid line touch over the bonus line with the correct foot and return.'),
 H('Toe Touch on Target','Toe touch',12,'Pads at ankle height','6 toe touches with each leg.|Success = a clean touch and a balanced return in one movement.'),
 H('Ankle Hold Success','Defence',10,'Mat, raider','10 ankle-hold attempts against a live raider.|Success = the raider is stopped.'),
 G('Cant Hold','Breath and cant',2,'s','Stopwatch','Repeat "kabaddi" clearly in one breath while moving.',{sf:'Stop if there is dizziness.'}),
 H('Dubki Escape','Escape',8,'2 defenders with a chain','8 attempts to go under the chain.|Success = the raider reaches the mid line.')]],
khokho:['Sitting and getting up|Giving kho|Pole turn|Single and double chain|Dodging|Diving tag|Ring game',[
 L('Kho and Direction Run','Chasing',3,'s','Kho-kho field or 8 cones, stopwatch','From the sitting position get up on "kho" and sprint around the post to the end.'),
 L('Pole Turn','Pole turn',3,'s','Post, 5 m marks, stopwatch','Sprint 5 m, turn around the post holding it and sprint 5 m back.'),
 L('Zig-zag Run through the Squares','Dodging',2,'s','8 squares, stopwatch','Run the single chain through all 8 squares and back.'),
 G('Defence Time','Running defence',2,'s','Full chasing team, stopwatch','Time in court until the runner is tagged.'),
 H('Diving Tag','Tagging',8,'Mat or soft ground, moving partner','8 dives at a partner running past.|Success = a clean tag.',{sf:'Soft surface only.'}),
 H('Correct Kho','Giving kho',12,'8 sitting players','Give 12 khos at speed.|Success = touch and call together, from behind, without a foul.')]]
};
const OUT={};Object.keys(T).forEach(s=>{const [cr,L0]=T[s];OUT[s]=L0.map((d,i)=>Object.assign({id:s+'_'+(i+1)},d)).concat([{id:s+'_tech',ty:'rate',n:'Technique Checklist',k:'Technique (coach rating)',N:1,mx:5,u:'%',eq:'Video camera or phone, rating sheet',cr:cr.split('|'),pro:['Film or watch the athlete in normal training or in a match.','Rate every point from 1 to 5: 1 = not yet, 2 = sometimes with help, 3 = mostly correct, 4 = correct at speed, 5 = correct under match pressure.','The same coach should rate each time.']}])});
globalThis.SKDATA={R,T:OUT};
})();
