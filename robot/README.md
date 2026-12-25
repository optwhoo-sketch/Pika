# Pika robot firmware (micro:bit V2 in an ELECFREAKS TPBot)

Bluetooth UART, one text command per line, at most 20 bytes:

| Command | Meaning |
|---|---|
| `M,l,r` | wheel speeds, -100..100; must repeat at least every 600 ms |
| `S` | stop |
| `L,r,g,b` | headlight colour, 0..255 |
| `F,n` | LED matrix face: 0 happy, 1 sad, 2 surprised, 3 asleep, 4 heart |

The robot sends `D,cm` (distance ahead, 0 = nothing seen) about 3 times a second.
It stops by itself when the connection drops, when commands stop coming,
and when it would drive forward into something closer than 12 cm.
