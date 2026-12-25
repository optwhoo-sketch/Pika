// Pika, step 1: the robot obeys short text commands sent over Bluetooth.
// The command list is in README.md.

const COMMAND_TIMEOUT_MS = 600
const OBSTACLE_CM = 12

let left = 0
let right = 0
let lastMoveAt = 0
let connected = false
let distance = 0

function blocked(l: number, r: number): boolean {
    // The sonar returns 0 when it hears no echo, so 0 means "nothing seen".
    return l + r > 0 && distance > 0 && distance < OBSTACLE_CM
}

function drive(l: number, r: number) {
    if (l == left && r == right) return
    left = l
    right = r
    TPBot.setWheels(l, r)
}

function stop() {
    left = 0
    right = 0
    TPBot.stopCar()
}

function showFace(n: number) {
    if (n == 1) basic.showIcon(IconNames.Sad, 0)
    else if (n == 2) basic.showIcon(IconNames.Surprised, 0)
    else if (n == 3) basic.showIcon(IconNames.Asleep, 0)
    else if (n == 4) basic.showIcon(IconNames.Heart, 0)
    else basic.showIcon(IconNames.Happy, 0)
}

function numberAt(parts: string[], i: number, min: number, max: number): number {
    const n = i < parts.length ? parseInt(parts[i]) : 0
    return isNaN(n) ? 0 : Math.constrain(n, min, max)
}

function run(line: string) {
    const p = line.split(",")
    if (p[0] == "M") {
        lastMoveAt = input.runningTime()
        const l = numberAt(p, 1, -100, 100)
        const r = numberAt(p, 2, -100, 100)
        if (blocked(l, r)) drive(0, 0)
        else drive(l, r)
    } else if (p[0] == "S") {
        stop()
    } else if (p[0] == "L") {
        TPBot.headlightRGB(numberAt(p, 1, 0, 255), numberAt(p, 2, 0, 255), numberAt(p, 3, 0, 255))
    } else if (p[0] == "F") {
        showFace(numberAt(p, 1, 0, 4))
    }
}

bluetooth.onBluetoothConnected(function () {
    connected = true
    showFace(0)
    TPBot.headlightRGB(0, 80, 0)
})

bluetooth.onBluetoothDisconnected(function () {
    connected = false
    stop()
    showFace(3)
    TPBot.headlightRGB(0, 0, 40)
})

bluetooth.onUartDataReceived("\n", function () {
    run(bluetooth.uartReadUntil("\n"))
})

stop()
showFace(3)
TPBot.headlightRGB(0, 0, 40)
bluetooth.startUartService()

// Safety: stop when the phone goes quiet or something is right ahead.
control.inBackground(function () {
    while (true) {
        distance = TPBot.sonarReturn(TPBot.SonarUnit.Centimeters, 200)
        const moving = left != 0 || right != 0
        if (moving && (blocked(left, right) || input.runningTime() - lastMoveAt > COMMAND_TIMEOUT_MS)) stop()
        basic.pause(60)
    }
})

control.inBackground(function () {
    while (true) {
        if (connected) bluetooth.uartWriteString("D," + distance + "\n")
        basic.pause(300)
    }
})
