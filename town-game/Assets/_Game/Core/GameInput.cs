using UnityEngine;
using UnityEngine.InputSystem;

namespace TownGame
{
    /// <summary>
    /// 把键盘、手柄和触屏合并成一套输入，其他脚本只读这里。
    /// 执行顺序在 EventSystem 之后、其他脚本之前，所以触屏输入当帧生效。
    /// </summary>
    [DefaultExecutionOrder(-100)]
    public class GameInput : MonoBehaviour
    {
        public static GameInput Instance { get; private set; }

        [Header("触屏控件")]
        public VirtualJoystick joystick;
        public LookArea lookArea;
        public HoldButton jumpButton;
        public HoldButton interactButton;
        public HoldButton gasButton;
        public HoldButton brakeButton;
        public HoldButton handbrakeButton;
        public HoldButton resetButton;

        [Header("视角灵敏度")]
        [Tooltip("手指划过整个屏幕高度时转动的角度")]
        public float dragDegreesPerScreen = 200f;
        [Tooltip("手柄右摇杆每秒转动的角度")]
        public float stickDegreesPerSecond = 160f;

        /// <summary>步行方向，x 为右，y 为前，长度不超过 1。</summary>
        public Vector2 Move { get; private set; }
        /// <summary>本帧视角转动角度，x 为水平，y 为向上。</summary>
        public Vector2 Look { get; private set; }
        public bool Sprint { get; private set; }
        public bool JumpPressed { get; private set; }
        public bool InteractPressed { get; private set; }
        public bool ResetPressed { get; private set; }
        /// <summary>1 为油门，-1 为刹车或倒车。</summary>
        public float Drive { get; private set; }
        public float Steer { get; private set; }
        public bool Handbrake { get; private set; }

        void Awake()
        {
            Instance = this;
            Application.targetFrameRate = 60;
        }

        void OnDestroy()
        {
            if (Instance == this) Instance = null;
        }

        void Update()
        {
            Vector2 move = joystick.Value;
            // 摇杆推到底就是跑，右手可以专心控制镜头
            bool sprint = move.magnitude > 0.95f;
            Vector2 look = lookArea.ConsumeDelta() * (dragDegreesPerScreen / Screen.height);
            bool jump = jumpButton.ConsumePress();
            bool interact = interactButton.ConsumePress();
            bool reset = resetButton.ConsumePress();
            float drive = (gasButton.IsHeld ? 1f : 0f) - (brakeButton.IsHeld ? 1f : 0f);
            bool handbrake = handbrakeButton.IsHeld;

            Keyboard kb = Keyboard.current;
            if (kb != null)
            {
                float x = (kb.dKey.isPressed ? 1f : 0f) - (kb.aKey.isPressed ? 1f : 0f);
                float y = (kb.wKey.isPressed ? 1f : 0f) - (kb.sKey.isPressed ? 1f : 0f);
                move += new Vector2(x, y);
                drive += y;
                sprint |= kb.leftShiftKey.isPressed;
                jump |= kb.spaceKey.wasPressedThisFrame;
                handbrake |= kb.spaceKey.isPressed;
                interact |= kb.eKey.wasPressedThisFrame;
                reset |= kb.rKey.wasPressedThisFrame;
            }

            Gamepad pad = Gamepad.current;
            if (pad != null)
            {
                move += pad.leftStick.ReadValue();
                look += pad.rightStick.ReadValue() * (stickDegreesPerSecond * Time.deltaTime);
                drive += pad.rightTrigger.ReadValue() - pad.leftTrigger.ReadValue();
                sprint |= pad.leftShoulder.isPressed;
                jump |= pad.buttonSouth.wasPressedThisFrame;
                handbrake |= pad.buttonSouth.isPressed;
                interact |= pad.buttonNorth.wasPressedThisFrame;
                reset |= pad.buttonWest.wasPressedThisFrame;
            }

            Move = Vector2.ClampMagnitude(move, 1f);
            Steer = Mathf.Clamp(move.x, -1f, 1f);
            Drive = Mathf.Clamp(drive, -1f, 1f);
            Look = look;
            Sprint = sprint;
            JumpPressed = jump;
            InteractPressed = interact;
            ResetPressed = reset;
            Handbrake = handbrake;
        }
    }
}
