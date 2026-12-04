// Runs before the router starts (main.tsx imports it right after oldLinks):
// a ?motion=on|off|system link sets the motion choice and leaves the address
// clean, and the page is marked so CSS follows the choice (lib/motionPref).
import { applyMotionPref, motionFromLink } from './lib/motionPref'

motionFromLink()
applyMotionPref()
