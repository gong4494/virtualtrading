using UnityEngine;

namespace TownGame
{
    /// <summary>步行、跑步和跳跃。开车时会被 PlayerDriver 关闭。</summary>
    [RequireComponent(typeof(CharacterController))]
    public class PlayerMotor : MonoBehaviour
    {
        public OrbitCamera orbitCamera;
        public float walkSpeed = 3f;
        public float runSpeed = 6.5f;
        public float acceleration = 30f;
        public float turnSpeed = 720f;
        public float jumpHeight = 1.1f;
        public float gravity = -22f;
        [Tooltip("离开平台边缘后仍可起跳的时间")]
        public float coyoteTime = 0.12f;
        [Tooltip("落地前提前按跳跃仍然有效的时间")]
        public float jumpBuffer = 0.12f;

        CharacterController controller;
        Vector3 horizontal;
        float vertical, lastGrounded, lastJumpPress;

        void Awake()
        {
            controller = GetComponent<CharacterController>();
        }

        void OnEnable()
        {
            horizontal = Vector3.zero;
            vertical = 0f;
            lastGrounded = lastJumpPress = float.NegativeInfinity;
        }

        void Update()
        {
            GameInput input = GameInput.Instance;
            float dt = Time.deltaTime;

            Vector3 wish = orbitCamera.YawRotation * new Vector3(input.Move.x, 0f, input.Move.y);
            horizontal = Vector3.MoveTowards(horizontal, wish * (input.Sprint ? runSpeed : walkSpeed), acceleration * dt);

            if (wish.sqrMagnitude > 0.01f)
                transform.rotation = Quaternion.RotateTowards(transform.rotation, Quaternion.LookRotation(wish), turnSpeed * dt);

            if (controller.isGrounded)
            {
                lastGrounded = Time.time;
                if (vertical < 0f) vertical = -2f; // 轻压地面，下坡不会一跳一跳
            }
            if (input.JumpPressed) lastJumpPress = Time.time;
            if (Time.time - lastJumpPress <= jumpBuffer && Time.time - lastGrounded <= coyoteTime)
            {
                vertical = Mathf.Sqrt(-2f * gravity * jumpHeight);
                lastGrounded = lastJumpPress = float.NegativeInfinity;
            }
            vertical += gravity * dt;

            CollisionFlags flags = controller.Move((horizontal + Vector3.up * vertical) * dt);
            if ((flags & CollisionFlags.Above) != 0 && vertical > 0f) vertical = 0f;
        }
    }
}
