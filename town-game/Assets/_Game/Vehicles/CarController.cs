using UnityEngine;

namespace TownGame
{
    /// <summary>
    /// 射线悬挂的街机风格汽车，受力公式在 CarPhysics。
    /// 车轮顺序：左前、右前、左后、右后。
    /// </summary>
    [RequireComponent(typeof(Rigidbody))]
    public class CarController : MonoBehaviour, IInteractable
    {
        public CarTuning tuning;
        [Tooltip("悬挂顶端位置，左前、右前、左后、右后")]
        public Transform[] mounts = new Transform[4];
        [Tooltip("车轮外观，顺序同上")]
        public Transform[] wheelVisuals = new Transform[4];

        readonly float[] wheelDrop = new float[4];
        Rigidbody body;
        float drive, steer, steerAngle, spin;
        bool handbrake;

        public float ForwardSpeed => Vector3.Dot(body.linearVelocity, transform.forward);
        public float Speed => body.linearVelocity.magnitude;
        public float MaxSpeed => tuning.settings.maxSpeed;

        public string Prompt => "上车";
        public bool CanInteract => true;
        public void Interact(PlayerInteractor player) => player.Driver.Enter(this);

        void Awake()
        {
            body = GetComponent<Rigidbody>();
            body.interpolation = RigidbodyInterpolation.Interpolate;
            body.collisionDetectionMode = CollisionDetectionMode.ContinuousDynamic;
            for (int i = 0; i < 4; i++) wheelDrop[i] = tuning.settings.suspensionLength;
        }

        public void SetInput(float newDrive, float newSteer, bool newHandbrake)
        {
            drive = newDrive;
            steer = newSteer;
            handbrake = newHandbrake;
        }

        /// <summary>翻车或卡住时，原地扶正。</summary>
        public void ResetUpright()
        {
            Vector3 forward = Vector3.ProjectOnPlane(transform.forward, Vector3.up);
            if (forward.sqrMagnitude < 0.01f) forward = Vector3.forward;
            body.linearVelocity = Vector3.zero;
            body.angularVelocity = Vector3.zero;
            body.position += Vector3.up;
            body.rotation = Quaternion.LookRotation(forward);
        }

        void FixedUpdate()
        {
            CarSettings s = tuning.settings;
            float dt = Time.fixedDeltaTime;
            // 每步都写入，这样运行时改参数立即生效
            body.mass = s.mass;
            body.centerOfMass = s.centerOfMass;

            float speed = ForwardSpeed;
            steerAngle = Mathf.MoveTowards(steerAngle, steer * CarPhysics.SteerLimit(s, speed), s.steerSpeed * dt);

            var controls = new CarPhysics.Controls
            {
                drive = drive,
                steerAngle = steerAngle,
                handbrake = handbrake,
                forwardSpeed = speed,
            };

            Vector3 up = transform.up;
            float rayLength = s.suspensionLength + s.wheelRadius;
            for (int i = 0; i < 4; i++)
            {
                Vector3 origin = mounts[i].position;
                if (!Physics.Raycast(origin, -up, out RaycastHit hit, rayLength,
                        Physics.DefaultRaycastLayers, QueryTriggerInteraction.Ignore))
                {
                    wheelDrop[i] = s.suspensionLength;
                    continue;
                }

                wheelDrop[i] = Mathf.Max(0f, hit.distance - s.wheelRadius);
                var wheel = new CarPhysics.Wheel
                {
                    isFront = i < 2,
                    compression = rayLength - hit.distance,
                    normal = hit.normal,
                    velocity = body.GetPointVelocity(hit.point),
                    carForward = transform.forward,
                    carRight = transform.right,
                };
                CarPhysics.ComputeForces(s, wheel, controls, dt, out Vector3 support, out Vector3 friction);
                body.AddForceAtPosition(support, hit.point);

                // 摩擦力作用点抬高到接近重心，减少侧倾和翻车
                float toCenter = Vector3.Dot(body.worldCenterOfMass - hit.point, up);
                body.AddForceAtPosition(friction, hit.point + up * (toCenter * (1f - s.bodyRoll)));
            }
        }

        void Update()
        {
            float radius = tuning.settings.wheelRadius;
            spin = Mathf.Repeat(spin + ForwardSpeed / radius * Mathf.Rad2Deg * Time.deltaTime, 360f);
            for (int i = 0; i < 4; i++)
            {
                wheelVisuals[i].localPosition = mounts[i].localPosition + Vector3.down * wheelDrop[i];
                wheelVisuals[i].localRotation = Quaternion.Euler(spin, i < 2 ? steerAngle : 0f, 0f);
            }
        }
    }
}
