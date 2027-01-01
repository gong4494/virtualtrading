using UnityEngine;

namespace TownGame
{
    /// <summary>负责上下车，并把驾驶输入交给当前的车。</summary>
    [RequireComponent(typeof(CharacterController), typeof(PlayerMotor))]
    public class PlayerDriver : MonoBehaviour
    {
        public OrbitCamera orbitCamera;
        [Tooltip("角色外观，开车时隐藏")]
        public GameObject model;
        [Tooltip("车速低于此值（米/秒）才能下车")]
        public float maxExitSpeed = 2.5f;

        CharacterController controller;
        PlayerMotor motor;

        public CarController Car { get; private set; }
        public bool IsDriving => Car != null;
        public bool CanExit => IsDriving && Car.Speed < maxExitSpeed;

        void Awake()
        {
            controller = GetComponent<CharacterController>();
            motor = GetComponent<PlayerMotor>();
        }

        void Update()
        {
            if (!IsDriving) return;
            GameInput input = GameInput.Instance;
            Car.SetInput(input.Drive, input.Steer, input.Handbrake);
            if (input.ResetPressed) Car.ResetUpright();
        }

        public void Enter(CarController car)
        {
            if (IsDriving) return;
            Car = car;
            motor.enabled = false;
            controller.enabled = false;
            model.SetActive(false);
            transform.SetParent(car.transform);
            transform.localPosition = Vector3.zero;
            transform.localRotation = Quaternion.identity;
            orbitCamera.Follow(car.transform, car);
        }

        public bool TryExit()
        {
            if (!CanExit) return false;

            CarController car = Car;
            Vector3 exit = FindExitPoint(car);
            car.SetInput(0f, 0f, false);
            Car = null;

            transform.SetParent(null);
            transform.SetPositionAndRotation(exit, Quaternion.Euler(0f, car.transform.eulerAngles.y, 0f));
            model.SetActive(true);
            controller.enabled = true;
            motor.enabled = true;
            orbitCamera.Follow(transform, null);
            return true;
        }

        // 依次尝试左、右、后、前，都被挡住就站到车顶
        Vector3 FindExitPoint(CarController car)
        {
            Transform t = car.transform;
            Vector3 center = t.position + Vector3.up * 0.6f;
            Vector3 forward = Vector3.ProjectOnPlane(t.forward, Vector3.up).normalized;
            if (forward == Vector3.zero) forward = Vector3.forward;
            Vector3 right = Vector3.Cross(Vector3.up, forward);

            if (TryStand(center, -right * 1.7f, out Vector3 point)) return point;
            if (TryStand(center, right * 1.7f, out point)) return point;
            if (TryStand(center, -forward * 3f, out point)) return point;
            if (TryStand(center, forward * 3f, out point)) return point;
            return t.position + Vector3.up * 2f;
        }

        bool TryStand(Vector3 center, Vector3 offset, out Vector3 point)
        {
            point = default;
            const QueryTriggerInteraction ignore = QueryTriggerInteraction.Ignore;
            int mask = Physics.DefaultRaycastLayers;

            // 中间有墙就不能从这边下车（射线从车内出发，不会打到车身自己）
            if (Physics.Raycast(center, offset.normalized, out RaycastHit wall, offset.magnitude, mask, ignore)
                && !wall.transform.IsChildOf(Car.transform)) return false;
            if (!Physics.Raycast(center + offset, Vector3.down, out RaycastHit ground, 3f, mask, ignore)) return false;

            float r = controller.radius;
            Vector3 feet = ground.point + Vector3.up * 0.1f;
            if (Physics.CheckCapsule(feet + Vector3.up * r, feet + Vector3.up * (controller.height - r), r, mask, ignore))
                return false;
            point = feet;
            return true;
        }
    }
}
